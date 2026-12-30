import test from 'node:test'
import assert from 'node:assert/strict'
import { collectDirectUserText, recallEntries, renderRecall } from '../lib/recall.js'

const entries = [
  {
    id: 'mem_a', category: 'preference', title: '回复风格', content: '用户喜欢简洁、直接的中文回复',
    tags: ['回复风格', '简洁', '中文'], tier: 'permanent', updatedAt: '2026-01-03T00:00:00.000Z',
  },
  {
    id: 'mem_b', category: 'project', title: '编辑器偏好', content: '使用 VS Code，并开启 Vim 键位',
    tags: ['vscode', '编辑器'], tier: 'important', updatedAt: '2026-01-02T00:00:00.000Z',
  },
  {
    id: 'mem_c', category: 'knowledge', title: 'PowerShell 配置', content: 'PowerShell 7 是日常 shell',
    tags: ['shell', 'powershell'], tier: 'longterm', updatedAt: '2026-01-01T00:00:00.000Z',
  },
]

test('recalls entries by tag, title term, and explicit #keyword', () => {
  assert.equal(recallEntries(entries, '以后回复请按我的回复风格来').matches[0].id, 'mem_a')
  assert.equal(recallEntries(entries, '我平时用 vscode 写代码').matches[0].id, 'mem_b')
  assert.equal(recallEntries(entries, '还记得 #shell 吗').matches[0].id, 'mem_c')
  assert.equal(recallEntries(entries, '我在配置 PowerShell').matches[0].id, 'mem_c')
  assert.equal(recallEntries(entries, '今天天气不错，出去走走').total, 0)
  assert.equal(recallEntries(entries, '回复').total, 0, 'a single weak title bigram stays below the threshold')
})

test('recall is bounded, ranked by score then tier, and can be configured', () => {
  const synthetic = [1, 2, 3].map(index => ({
    id: `mem_${index}`, category: 'other', title: `条目 ${index}`, content: '共享关键词',
    tags: ['common'], tier: ['temporary', 'longterm', 'important'][index - 1],
    updatedAt: `2026-01-0${index}T00:00:00.000Z`,
  }))
  const limited = recallEntries(synthetic, '请看看 common', { maxEntries: 2 })
  assert.equal(limited.total, 3)
  assert.deepEqual(limited.matches.map(entry => entry.id), ['mem_3', 'mem_2'])
  assert.equal(recallEntries(synthetic, '请看看 common', { minScore: 100 }).total, 0)
  assert.deepEqual(recallEntries([], 'common').matches, [])
})

test('collectDirectUserText only reads direct user messages', () => {
  const text = collectDirectUserText([
    { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '关键词在这里' }] },
    { role: 'user', source: { kind: 'runtime-context' }, content: [{ type: 'text', text: '运行上下文' }] },
    { role: 'user', source: { kind: 'organized-memory', form: 'recall' }, content: [{ type: 'text', text: '旧召回' }] },
    { role: 'assistant', source: { kind: 'model' }, content: [{ type: 'text', text: '助手文本' }] },
    { role: 'user', source: { kind: 'user' }, content: [{ type: 'image', data: 'x' }] },
  ])
  assert.equal(text, '关键词在这里')
})

test('renderRecall stays bounded and mentions omitted matches', () => {
  const longEntry = {
    ...entries[0], content: '很长的事实。'.repeat(200),
  }
  const text = renderRecall([longEntry], { total: 5, maxChars: 800 })
  assert.match(text, /\[Memory recall\]/)
  assert.match(text, /mem_a/)
  assert.match(text, /…/)
  assert.match(text, /4 more matching memories/)
  assert.ok(text.length <= 800)
  assert.equal(renderRecall([], { total: 0 }), '')
})
