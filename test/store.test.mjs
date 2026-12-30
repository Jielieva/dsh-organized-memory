import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  CATEGORY_IDS,
  MemoryError,
  createMemoryStore,
  renderDigest,
} from '../lib/store.js'
import { TIER_IDS } from '../lib/tiers.js'

async function makeStore(t, options = {}) {
  const dir = await fs.mkdtemp(join(tmpdir(), 'organized-memory-test-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const warnings = []
  const store = createMemoryStore({ dir, onWarn: message => warnings.push(message), ...options })
  await store.load()
  return { dir, store, warnings }
}

async function expectCode(promiseOrFunction, code) {
  try {
    await (typeof promiseOrFunction === 'function' ? promiseOrFunction() : promiseOrFunction)
  } catch (error) {
    assert.ok(error instanceof MemoryError, `expected MemoryError, got ${error}`)
    assert.equal(error.code, code)
    return error
  }
  assert.fail(`expected MemoryError ${code}`)
}

test('saves, deduplicates by category + title, and survives reload', async (t) => {
  const { dir, store } = await makeStore(t)
  const first = await store.save({ category: 'identity', title: '称呼', content: '用户叫小王', tags: ['用户'], tier: 'permanent' })
  assert.equal(first.created, true)
  assert.match(first.entry.id, /^mem_[a-z0-9]{10}$/)
  const second = await store.save({ category: 'identity', title: '称呼', content: '用户叫小王，是一名程序员' })
  assert.equal(second.created, false)
  assert.equal(second.entry.id, first.entry.id)
  assert.equal(second.entry.content, '用户叫小王，是一名程序员')
  assert.equal(second.entry.tier, 'permanent', 'unchanged fields are preserved')
  assert.equal(store.stats().count, 1, 'same category + title updates instead of duplicating')

  const raw = JSON.parse(await fs.readFile(join(dir, 'memory.json'), 'utf8'))
  assert.equal(raw.version, 2)
  assert.equal(raw.revision, 2)
  assert.equal(raw.entries.length, 1)

  const reloaded = createMemoryStore({ dir })
  await reloaded.load()
  assert.equal(reloaded.get(first.entry.id).content, '用户叫小王，是一名程序员')
  const mirror = await fs.readFile(join(dir, 'memory.md'), 'utf8')
  assert.match(mirror, /用户叫小王/)
  assert.match(mirror, /称呼/)
})

test('updates by id, including partial updates, and rejects title clashes', async (t) => {
  const { store } = await makeStore(t)
  const a = (await store.save({ category: 'preference', title: '回复风格', content: '简洁' })).entry
  const b = (await store.save({ category: 'preference', title: '编辑器', content: 'VS Code' })).entry

  const partial = await store.save({ id: a.id, content: '简洁、直接' })
  assert.equal(partial.created, false)
  assert.equal(partial.entry.title, '回复风格')
  assert.equal(partial.entry.content, '简洁、直接')

  await expectCode(store.save({ id: a.id, title: '编辑器' }), 'DUPLICATE_TITLE')
  const moved = await store.save({ id: a.id, category: 'rule', title: '回复规则' })
  assert.equal(moved.entry.category, 'rule')
  assert.equal(store.stats().count, 2)
  assert.ok(store.get(b.id))
})

test('rejects invalid categories, fields, tags, and tiers', async (t) => {
  const { store } = await makeStore(t)
  await expectCode(store.save({ category: 'nonsense', title: 'x', content: 'y' }), 'INVALID_CATEGORY')
  await expectCode(store.save({ category: 'other', title: 'x'.repeat(121), content: 'y' }), 'INVALID_TITLE')
  await expectCode(store.save({ category: 'other', title: 'x', content: 'y'.repeat(2001) }), 'INVALID_CONTENT')
  await expectCode(store.save({ category: 'other', title: 'x', content: 'y', tier: 'nonsense' }), 'INVALID_TIER')
  await expectCode(store.save({ category: 'other', title: 'x', content: 'y', importance: 6 }), 'INVALID_TIER')
  await expectCode(store.save({ category: 'other', title: 'x', content: 'y', tags: Array.from({ length: 9 }, (_, i) => `t${i}`) }), 'INVALID_TAGS')
  await expectCode(store.save({ category: 'other', title: 'x', content: 'y', tags: ['t'.repeat(33)] }), 'INVALID_TAGS')
  assert.equal(store.stats().count, 0, 'failed writes leave memory unchanged')

  for (const category of CATEGORY_IDS) {
    await store.save({ category, title: `title-${category}`, content: 'fact' })
  }
  assert.equal(store.stats().count, CATEGORY_IDS.length)
})

test('allows unlimited entries and reports only the current count', async (t) => {
  const { store } = await makeStore(t)
  for (let index = 0; index < 30; index += 1) {
    await store.save({ category: 'project', title: `条目 ${index}`, content: `内容 ${index}` })
  }
  const stats = store.stats()
  assert.equal(stats.count, 30)
  assert.equal('maxEntries' in stats, false)
  const first = store.snapshot()[0]
  await store.remove(first.id)
  assert.equal(store.stats().count, 29)
})

test('searches keywords, ranks matches, and filters by category and tag', async (t) => {
  const { store } = await makeStore(t)
  const style = (await store.save({
    category: 'preference', title: '回复风格', content: '用户喜欢简洁的中文回复', tags: ['语言', '风格'], tier: 'permanent',
  })).entry
  const plugin = (await store.save({
    category: 'project', title: '记忆插件', content: '正在开发跨会话记忆插件', tags: ['plugin'], tier: 'important',
  })).entry
  const shell = (await store.save({
    category: 'knowledge', title: 'PowerShell', content: 'PowerShell 7 的工作目录与命令', tags: ['shell'], tier: 'longterm',
  })).entry

  const byKeyword = store.search({ query: '简洁' })
  assert.equal(byKeyword.entries[0].id, style.id)
  assert.equal(byKeyword.entries[0].content, '用户喜欢简洁的中文回复')

  assert.deepEqual(store.search({ tag: 'plugin' }).entries.map(entry => entry.id), [plugin.id])
  assert.deepEqual(store.search({ category: 'knowledge', query: 'shell' }).entries.map(entry => entry.id), [shell.id])
  assert.equal(store.search({ query: '完全不存在的词' }).total, 0)
  assert.equal(store.search({ limit: 2 }).entries.length, 2)
  assert.equal(store.search({ query: '记忆 插件' }).entries[0].id, plugin.id)

  const index = store.list({ category: 'preference' })
  assert.equal(index.total, 1)
  assert.equal(index.entries[0].id, style.id)
  assert.equal('content' in index.entries[0], false, 'list is a compact index')
})

test('digest is grouped, deterministic, budgeted, and reports omissions', async (t) => {
  const { store } = await makeStore(t)
  assert.equal(store.digest(), '', 'empty memory has no digest')
  const identity = (await store.save({
    category: 'identity', title: '称呼', content: '用户叫小王', tier: 'permanent',
  })).entry
  await store.save({ category: 'rule', title: '回复语言', content: '始终用中文回复', tier: 'permanent' })
  const first = store.digest()
  const second = store.digest()
  assert.equal(first, second, 'digest text is stable while memory is unchanged')
  assert.match(first, /\[Cross-session memory\]/)
  assert.match(first, /## identity/)
  assert.match(first, /## rule/)
  assert.ok(first.includes(identity.id))

  const budgeted = await makeStore(t, { briefMaxChars: 600 })
  for (let i = 0; i < 12; i += 1) {
    await budgeted.store.save({
      category: 'knowledge',
      title: `知识点 ${i}`,
      content: `这是一段比较长的内容，用来占满摘要预算，编号 ${i}。`.repeat(4),
      tier: TIER_IDS[i % TIER_IDS.length],
    })
  }
  const limited = budgeted.store.digest()
  assert.ok(limited.length <= 600, `digest length ${limited.length} exceeds 600`)
  assert.match(limited, /not shown/)
  assert.ok(limited.includes('Cross-session memory'))

  const changed = store.digest()
  await store.save({ id: identity.id, content: '用户叫小王，是程序员' })
  assert.notEqual(store.digest(), changed, 'digest changes after a memory update')
})

test('recovers from corrupt memory.json without crashing', async (t) => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'organized-memory-corrupt-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  await fs.writeFile(join(dir, 'memory.json'), '{ not valid json', 'utf8')
  await fs.writeFile(join(dir, 'memory.md'), '# stale mirror\n\nold entry\n', 'utf8')
  const warnings = []
  const store = createMemoryStore({ dir, onWarn: message => warnings.push(message) })
  const result = await store.load()
  assert.equal(result.recovered, true)
  assert.ok(result.backup)
  assert.ok(warnings.length >= 1)
  const files = await fs.readdir(dir)
  assert.ok(files.some(name => name.startsWith('memory.corrupt-') && name.endsWith('.json')))
  assert.ok(files.some(name => name.startsWith('memory.corrupt-') && name.endsWith('.md')))
  const mirror = await fs.readFile(join(dir, 'memory.md'), 'utf8')
  assert.ok(!mirror.includes('old entry'), 'stale mirror content is cleared on recovery')
  await store.save({ category: 'other', title: '新条目', content: '恢复后仍可写入' })
  assert.equal(store.stats().count, 1)
})

test('rejects a stale edit when expectedUpdatedAt is supplied', async (t) => {
  const { store } = await makeStore(t)
  const first = (await store.save({ category: 'preference', title: '风格', content: '旧内容' })).entry
  const updated = (await store.save({ id: first.id, content: '新内容' })).entry
  await expectCode(store.save({
    id: first.id, content: '覆盖旧内容', expectedUpdatedAt: '2000-01-01T00:00:00.000Z',
  }), 'CONFLICT')
  assert.equal(store.get(first.id).content, '新内容', 'a stale edit does not overwrite the newer entry')
  const ok = await store.save({ id: first.id, content: '再次修改', expectedUpdatedAt: updated.updatedAt })
  assert.equal(ok.entry.content, '再次修改')
})

test('normalizes titles for deduplication and save', async (t) => {
  const { store } = await makeStore(t)
  const first = (await store.save({ category: 'preference', title: '回复风格', content: '简洁' })).entry
  const second = await store.save({ category: 'preference', title: '回复 风格。', content: '更简洁' })
  assert.equal(second.created, false)
  assert.equal(second.entry.id, first.id)
  assert.equal(store.stats().count, 1)
  assert.equal(store.get(first.id).content, '更简洁')
})

test('automatically merges identical-content entries in the same category on save', async (t) => {
  const { store } = await makeStore(t)
  const first = (await store.save({
    category: 'project', title: '项目甲', content: '同一个事实', tags: ['a'], tier: 'permanent',
  })).entry
  const second = await store.save({
    category: 'project', title: '项目乙', content: '同一个事实', tags: ['b'], tier: 'longterm',
  })
  assert.equal(store.stats().count, 1)
  assert.equal(second.created, false)
  assert.equal(second.entry.id, first.id)
  assert.equal(second.entry.content, '同一个事实')
  assert.deepEqual(second.entry.tags, ['a', 'b'])
  assert.equal(second.entry.tier, 'permanent')
})

test('manual tidy merges duplicates when automatic tidying is disabled', async (t) => {
  const { store } = await makeStore(t, { autoTidy: false })
  await store.save({ category: 'knowledge', title: 'A', content: '同一内容', tier: 'important' })
  await store.save({ category: 'knowledge', title: 'B', content: '同一内容', tier: 'important' })
  assert.equal(store.stats().count, 2)
  const stated = store.stats()
  assert.equal(stated.byTier.important, 2)
  const result = await store.tidy()
  assert.equal(result.merged, 1)
  assert.equal(store.stats().count, 1)
  assert.equal(store.snapshot()[0].tier, 'important')
})

test('automatically compresses low-tier entries at the compression threshold', async (t) => {
  const { dir, store } = await makeStore(t, { compressTriggerEntries: 4 })
  for (let index = 1; index <= 3; index += 1) {
    await store.save({
      category: 'other', title: `要点 ${index}`, content: `低档位内容 ${index}`, tier: 'temporary',
    })
  }
  assert.equal(store.stats().count, 3, 'below the trigger nothing is compressed')
  await store.save({ category: 'other', title: '要点 4', content: '低档位内容 4', tier: 'temporary' })
  assert.equal(store.stats().count, 2, 'three older low-tier entries fold into one compressed entry')
  const compressed = store.snapshot().find(entry => entry.compressed === true)
  assert.ok(compressed)
  assert.match(compressed.content, /要点 1/)
  assert.match(compressed.content, /要点 3/)
  assert.equal(compressed.tier, 'temporary')
  assert.ok(store.snapshot().some(entry => entry.title === '要点 4'), 'the just-saved entry is not compressed in the same operation')
  const reloaded = createMemoryStore({ dir, compressTriggerEntries: 4 })
  await reloaded.load()
  assert.equal(reloaded.stats().count, 2)
  assert.ok(reloaded.snapshot().some(entry => entry.compressed === true))
})

test('merge rejects a stale target revision', async (t) => {
  const { store } = await makeStore(t)
  const target = (await store.save({ category: 'project', title: '目标', content: '旧' })).entry
  const source = (await store.save({ category: 'project', title: '来源', content: '新增' })).entry
  await expectCode(store.merge({
    id: target.id, mergeIds: [source.id], expectedUpdatedAt: '2000-01-01T00:00:00.000Z',
  }), 'CONFLICT')
  assert.equal(store.stats().count, 2, 'a refused merge changes nothing')
  const merged = await store.merge({ id: target.id, mergeIds: [source.id], expectedUpdatedAt: target.updatedAt })
  assert.equal(store.stats().count, 1)
  assert.equal(merged.entry.content, '旧\n新增')
})

test('refuses credential-like content and keeps memory clean', async (t) => {
  const { store } = await makeStore(t)
  await expectCode(store.save({ category: 'other', title: '密钥', content: 'API key: sk-1234567890abcdefghijklmnop' }), 'SECRET_DETECTED')
  await expectCode(store.save({ category: 'other', title: '配置', content: 'password = hunter2hunter2' }), 'SECRET_DETECTED')
  await expectCode(store.save({ category: 'other', title: '令牌', content: '-----BEGIN OPENSSH PRIVATE KEY-----\nabc' }), 'SECRET_DETECTED')
  assert.equal(store.stats().count, 0)
  await store.save({ category: 'preference', title: '密码管理', content: '用户使用密码管理器，偏好更长的口令' })
  assert.equal(store.stats().count, 1, 'ordinary prose about passwords is still allowed')
})

test('merges duplicate entries, combines tags and content, and removes the sources', async (t) => {
  const { store } = await makeStore(t)
  const first = (await store.save({
    category: 'project', title: '编辑器', content: '使用 VS Code', tags: ['tool'], tier: 'longterm',
  })).entry
  const second = (await store.save({
    category: 'project', title: '编辑器偏好', content: '使用 VS Code 并且开启 vim 键位', tags: ['编辑器'], tier: 'permanent',
  })).entry
  const unrelated = (await store.save({
    category: 'rule', title: '其他规则', content: '无关内容', tags: ['x'],
  })).entry
  const merged = await store.merge({ id: first.id, mergeIds: [second.id] })
  assert.equal(merged.entry.id, first.id)
  assert.equal(merged.entry.tier, 'permanent', 'tier is the highest of the merged entries')
  assert.deepEqual(merged.entry.tags, ['tool', '编辑器'])
  assert.equal(merged.entry.content, '使用 VS Code\n使用 VS Code 并且开启 vim 键位')
  assert.equal(merged.remaining, 2)
  assert.equal(store.get(second.id), null, 'source entry is removed')
  assert.ok(store.get(unrelated.id))
  await expectCode(store.merge({ id: first.id, mergeIds: [] }), 'INVALID_INPUT')
  await expectCode(store.merge({ id: first.id, mergeIds: ['mem_missing'] }), 'NOT_FOUND')
  await expectCode(store.merge({ id: 'mem_missing', mergeIds: [unrelated.id] }), 'NOT_FOUND')

  const overridden = await store.merge({
    id: unrelated.id, mergeIds: [first.id], title: '最终规则', content: '合并后的最终说明', tags: ['final'], category: 'rule', tier: 'temporary',
  })
  assert.equal(overridden.entry.title, '最终规则')
  assert.equal(overridden.entry.content, '合并后的最终说明')
  assert.deepEqual(overridden.entry.tags, ['final'])
  assert.equal(overridden.entry.tier, 'temporary')
  assert.equal(store.stats().count, 1)
})

test('migrates legacy records to tiers, deduplicates them, and keeps the newest', async (t) => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'organized-memory-dedupe-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const recent = new Date(Date.now() - 60_000).toISOString()
  const entry = {
    category: 'project',
    title: '同一标题',
    content: '旧内容',
    tags: [],
    importance: 4,
    createdAt: recent,
    updatedAt: recent,
  }
  await fs.writeFile(join(dir, 'memory.json'), JSON.stringify({
    version: 1,
    revision: 5,
    updatedAt: recent,
    entries: [
      { ...entry, id: 'mem_old', content: '旧内容' },
      { ...entry, id: 'mem_new', content: '新内容', updatedAt: recent },
    ],
  }), 'utf8')
  const warnings = []
  const store = createMemoryStore({ dir, onWarn: message => warnings.push(message) })
  await store.load()
  assert.equal(store.stats().count, 1)
  assert.equal(store.snapshot()[0].id, 'mem_new')
  assert.equal(store.snapshot()[0].tier, 'important', 'legacy importance 4 migrates to important')
  assert.ok(warnings.some(message => message.includes('duplicate')))
})

test('maps legacy importance to tiers, defaults to longterm, and accepts aliases', async (t) => {
  const { store } = await makeStore(t)
  const temporary = await store.save({ category: 'other', title: '旧临时', content: 'a', importance: 1 })
  assert.equal(temporary.entry.tier, 'temporary')
  const important = await store.save({ category: 'other', title: '旧重要', content: 'b', importance: 4 })
  assert.equal(important.entry.tier, 'important')
  const permanent = await store.save({ category: 'other', title: '旧永久', content: 'c', importance: 5 })
  assert.equal(permanent.entry.tier, 'permanent')
  const fallback = await store.save({ category: 'other', title: '默认档位', content: 'd' })
  assert.equal(fallback.entry.tier, 'longterm')
  assert.equal('importance' in fallback.entry, false)
  const chinese = await store.save({ category: 'other', title: '中文档位', content: 'e', tier: '永久' })
  assert.equal(chinese.entry.tier, 'permanent')
  assert.equal(chinese.entry.reviewCount, 0)
  assert.equal(chinese.entry.nextReviewAt, null)
  const longEntry = await store.save({ category: 'other', title: '长期排期', content: 'f', tier: 'longterm' })
  assert.equal(Date.parse(longEntry.entry.nextReviewAt) - Date.parse(longEntry.entry.lastReviewedAt), 14 * 86400000)
})

test('reviews strengthen temporary entries and graduate them to longterm', async (t) => {
  let now = Date.parse('2026-01-01T00:00:00.000Z')
  const { store } = await makeStore(t, { now: () => now, promoteAfterReviews: 2 })
  const saved = (await store.save({ category: 'other', title: '临时事实', content: '短命', tier: 'temporary' })).entry
  assert.equal(saved.reviewCount, 0)
  assert.equal(saved.lastReviewedAt, '2026-01-01T00:00:00.000Z')
  assert.equal(saved.nextReviewAt, '2026-01-03T00:00:00.000Z')
  now += 2 * 86400000
  const first = await store.reviewMany([saved.id])
  assert.deepEqual(first.reviewed, [saved.id])
  assert.deepEqual(first.promoted, [])
  let entry = store.get(saved.id)
  assert.equal(entry.reviewCount, 1)
  assert.equal(entry.lastReviewedAt, '2026-01-03T00:00:00.000Z')
  assert.equal(entry.nextReviewAt, '2026-01-07T00:00:00.000Z')
  const second = await store.reviewMany([saved.id])
  assert.deepEqual(second.promoted, [saved.id])
  entry = store.get(saved.id)
  assert.equal(entry.tier, 'longterm')
  assert.equal(entry.reviewCount, 0)
  assert.equal(entry.nextReviewAt, '2026-01-17T00:00:00.000Z')
  assert.ok(store.reviewInfo(entry).retention > 0.999)
  const permanent = (await store.save({ category: 'other', title: '永久', content: 'x', tier: 'permanent' })).entry
  const before = permanent.lastReviewedAt
  await store.reviewMany([permanent.id])
  assert.equal(store.get(permanent.id).lastReviewedAt, before, 'permanent entries are not reviewed')
})

test('forgetting curve forgets temporary entries, demotes longterm, and protects important/permanent', async (t) => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'organized-memory-curve-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const warnings = []
  let now = Date.parse('2026-01-01T00:00:00.000Z')
  const store = createMemoryStore({ dir, now: () => now, onWarn: message => warnings.push(message) })
  await store.load()
  const temp = (await store.save({ category: 'other', title: '临时', content: '很快忘记', tier: 'temporary' })).entry
  const long = (await store.save({ category: 'knowledge', title: '长期', content: '较慢忘记', tier: 'longterm' })).entry
  const important = (await store.save({ category: 'project', title: '重要', content: '不会忘', tier: 'important' })).entry
  const permanent = (await store.save({ category: 'rule', title: '永久', content: '永不遗忘', tier: 'permanent' })).entry

  now += 6 * 86400000
  let result = await store.maintain()
  assert.equal(result.forgotten, 1)
  assert.equal(result.demoted, 0)
  assert.equal(store.get(temp.id), null)
  assert.equal(store.get(long.id).tier, 'longterm')

  now = Date.parse('2026-01-01T00:00:00.000Z') + 45 * 86400000
  result = await store.maintain()
  assert.equal(result.forgotten, 0)
  assert.equal(result.demoted, 1)
  assert.equal(store.get(long.id).tier, 'temporary')
  assert.equal(store.get(important.id).tier, 'important')
  assert.equal(store.get(permanent.id).tier, 'permanent')

  now = Date.parse('2026-01-01T00:00:00.000Z') + 51 * 86400000
  result = await store.maintain()
  assert.equal(result.forgotten, 1)
  assert.equal(result.demoted, 0)
  assert.equal(store.get(long.id), null)

  now = Date.parse('2026-01-01T00:00:00.000Z') + 1000 * 86400000
  result = await store.maintain()
  assert.equal(result.forgotten, 0)
  assert.equal(result.demoted, 0)
  assert.ok(store.get(important.id), 'important entries are never forgotten')
  assert.ok(store.get(permanent.id), 'permanent entries are never forgotten')

  const archive = JSON.parse(await fs.readFile(join(dir, 'memory-archive.json'), 'utf8'))
  assert.deepEqual(archive.entries.map(entry => entry.title).sort(), ['临时', '长期'].sort())
  assert.ok(archive.entries.every(entry => entry.forgottenReason === 'forgetting-curve'))
  assert.ok(warnings.some(message => message.includes('forgot')))
  assert.ok(warnings.some(message => message.includes('demoted')))
})

test('autoForget false keeps expired temporary entries', async (t) => {
  let now = Date.parse('2026-01-01T00:00:00.000Z')
  const { store } = await makeStore(t, { now: () => now, autoForget: false })
  const temp = (await store.save({ category: 'other', title: '临时', content: '保留', tier: 'temporary' })).entry
  now += 1000 * 86400000
  const result = await store.maintain()
  assert.deepEqual(result, { forgotten: 0, demoted: 0 })
  assert.ok(store.get(temp.id))
})

test('loading memory applies the forgetting curve and archives expired temporary entries', async (t) => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'organized-memory-load-curve-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const old = '2026-01-01T00:00:00.000Z'
  await fs.writeFile(join(dir, 'memory.json'), JSON.stringify({
    version: 2,
    revision: 3,
    updatedAt: old,
    entries: [
      {
        id: 'mem_temp', category: 'other', title: '过期临时', content: '应被遗忘',
        tags: [], tier: 'temporary', reviewCount: 0, lastReviewedAt: old, nextReviewAt: '2026-01-03T00:00:00.000Z',
        createdAt: old, updatedAt: old,
      },
      {
        id: 'mem_keep', category: 'project', title: '重要', content: '保留',
        tags: [], tier: 'important', reviewCount: 0, lastReviewedAt: old, nextReviewAt: '2026-01-31T00:00:00.000Z',
        createdAt: old, updatedAt: old,
      },
    ],
  }), 'utf8')
  const store = createMemoryStore({ dir, now: () => Date.parse('2026-12-29T00:00:00.000Z') })
  const result = await store.load()
  assert.equal(result.forgotten, 1)
  assert.equal(store.stats().count, 1)
  assert.equal(store.snapshot()[0].id, 'mem_keep')
  const archive = JSON.parse(await fs.readFile(join(dir, 'memory-archive.json'), 'utf8'))
  assert.equal(archive.entries[0].id, 'mem_temp')
  assert.equal(archive.entries[0].forgottenReason, 'forgetting-curve')
})

test('renderDigest filters unknown categories, and delete reports missing ids', async (t) => {
  const { store } = await makeStore(t)
  await expectCode(store.remove('mem_missing'), 'NOT_FOUND')
  const digest = renderDigest([{ id: 'mem_x', category: 'weird', title: 't', content: 'c', tags: [], tier: 'longterm', updatedAt: '2026-01-01T00:00:00.000Z' }], { maxChars: 3500 })
  assert.ok(!digest.includes('## weird'))
})
