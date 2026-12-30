import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createMemoryStore } from '../lib/store.js'
import {
  RPC_CHANNEL,
  createMemoryEndpoints,
  createMemoryRpcHandler,
  installMemoryRpc,
} from '../lib/rpc.js'

async function setup(t) {
  const dir = await fs.mkdtemp(join(tmpdir(), 'organized-memory-rpc-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const store = createMemoryStore({ dir })
  await store.load()
  const handler = createMemoryRpcHandler(store, { warn() {} })
  return { dir, store, handler }
}

test('RPC endpoints cover snapshot, version, save, delete, and merge', async (t) => {
  const { handler } = await setup(t)
  const empty = await handler('snapshot', {})
  assert.equal(empty.ok, true)
  assert.deepEqual(empty.value.entries, [])
  assert.equal(empty.value.stats.count, 0)

  const saved = await handler('save', {
    category: 'preference', title: '回复风格', content: '简洁直接', tags: ['风格'], tier: 'important',
  })
  assert.equal(saved.ok, true)
  assert.equal(saved.value.created, true)
  assert.equal(saved.value.stats.count, 1)
  assert.equal(saved.value.entry.tier, 'important')
  assert.equal(saved.value.entry.source, undefined, 'UI-created entries carry no fake session source')

  const version = await handler('version', {})
  assert.equal(version.ok, true)
  assert.equal(version.value.revision, 1)
  assert.equal(version.value.count, 1)

  const savedTwo = await handler('save', {
    category: 'preference', title: '编辑器', content: 'VS Code', tier: 'temporary',
  })
  const merged = await handler('merge', { id: saved.value.entry.id, mergeIds: [savedTwo.value.entry.id] })
  assert.equal(merged.ok, true)
  assert.equal(merged.value.remaining, 1)
  assert.deepEqual(merged.value.mergedIds, [savedTwo.value.entry.id])
  assert.match(merged.value.entry.content, /简洁直接/)
  assert.match(merged.value.entry.content, /VS Code/)

  const deleted = await handler('delete', { id: saved.value.entry.id })
  assert.equal(deleted.ok, true)
  assert.equal(deleted.value.remaining, 0)
})

test('RPC save checks expectedUpdatedAt when the UI supplies it', async (t) => {
  const { handler } = await setup(t)
  const saved = await handler('save', { category: 'preference', title: '风格', content: '旧内容' })
  assert.equal(saved.ok, true)
  const stale = await handler('save', {
    id: saved.value.entry.id, content: '覆盖', expectedUpdatedAt: '2000-01-01T00:00:00.000Z',
  })
  assert.equal(stale.ok, false)
  assert.equal(stale.error.code, 'CONFLICT')
  const current = await handler('save', {
    id: saved.value.entry.id, content: '新内容', expectedUpdatedAt: saved.value.entry.updatedAt,
  })
  assert.equal(current.ok, true)
  assert.equal(current.value.entry.content, '新内容')
})

test('RPC tidy compresses low-tier entries and reports the result', async (t) => {
  const { handler } = await setup(t)
  await handler('save', { category: 'other', title: '要点 A', content: '低档位内容 A', tier: 'temporary' })
  await handler('save', { category: 'other', title: '要点 B', content: '低档位内容 B', tier: 'temporary' })
  const result = await handler('tidy', {})
  assert.equal(result.ok, true)
  assert.equal(result.value.compressed, 2)
  assert.equal(result.value.groups, 1)
  assert.equal(result.value.forgotten, 0)
  assert.equal(result.value.demoted, 0)
  assert.equal(result.value.remaining, 1)
  assert.equal(result.value.stats.count, 1)
  const snapshot = await handler('snapshot', {})
  assert.equal(snapshot.value.entries[0].compressed, true)
  assert.equal(snapshot.value.entries[0].tier, 'temporary')
  assert.ok(snapshot.value.entries[0].review.retention > 0.99, 'snapshot includes forgetting-curve info')
  assert.match(snapshot.value.entries[0].content, /要点 A/)
})

test('RPC failures stay structured and never throw', async (t) => {
  const { handler } = await setup(t)
  const unknown = await handler('nope', {})
  assert.deepEqual(unknown, { ok: false, error: { code: 'BAD_REQUEST', message: 'unknown endpoint "nope"', details: {} } })

  const missingId = await handler('delete', {})
  assert.equal(missingId.ok, false)
  assert.equal(missingId.error.code, 'INVALID_INPUT')

  const secret = await handler('save', {
    category: 'other', title: '密钥', content: 'API key: sk-1234567890abcdefghijklmnop',
  })
  assert.equal(secret.ok, false)
  assert.equal(secret.error.code, 'SECRET_DETECTED')

  const badCategory = await handler('save', { category: 'nonsense', title: 'x', content: 'y' })
  assert.equal(badCategory.ok, false)
  assert.equal(badCategory.error.code, 'INVALID_CATEGORY')
})

test('createMemoryEndpoints exposes the same operations directly', async (t) => {
  const { store } = await setup(t)
  const endpoints = createMemoryEndpoints(store)
  const saved = await endpoints.save({ category: 'project', title: '项目', content: '说明' })
  assert.equal(saved.entry.title, '项目')
  const snapshot = await endpoints.snapshot()
  assert.equal(snapshot.entries.length, 1)
  assert.equal(snapshot.entries[0].tier, 'longterm')
  assert.equal(snapshot.entries[0].review.tier, 'longterm')
  assert.equal(snapshot.stats.count, 1)
  assert.equal(snapshot.stats.byTier.longterm, 1)
})

test('installs the authenticated Connection channel when available', async (t) => {
  const { store } = await setup(t)
  let channel = null
  let captured = null
  let disposed = false
  const ctx = {
    logger: { warn() {} },
    get(name) {
      if (name === 'connection') {
        return {
          rpc: {
            handle(candidate, fn) {
              channel = candidate
              captured = fn
              return async () => { disposed = true }
            },
          },
        }
      }
      return undefined
    },
    effect(fn) { return fn() },
  }
  const stop = installMemoryRpc({ ctx, store, log: { warn() {} } })
  assert.equal(channel, RPC_CHANNEL)
  const result = await captured('snapshot', {})
  assert.equal(result.ok, true)
  assert.equal(result.value.stats.count, 0)
  stop()
  assert.equal(disposed, true)
})

test('falls back to a trusted web route and upgrades to Connection later', async (t) => {
  const { store } = await setup(t)
  let connection = null
  let injectCallback = null
  let route = null
  let routeDisposed = false
  let connectionChannel = null
  const webServer = {
    register(candidate) {
      route = candidate
      return () => { routeDisposed = true }
    },
  }
  const ctx = {
    logger: { warn() {} },
    get(name) {
      if (name === 'connection') return connection
      if (name === 'webServer') return webServer
      return undefined
    },
    inject(services, callback) {
      if (services.includes('connection')) injectCallback = callback
      return () => {}
    },
    effect(fn) { return fn() },
  }
  const stop = installMemoryRpc({ ctx, store, log: { warn() {} } })
  assert.equal(route.kind, 'prefix')
  assert.equal(route.path, RPC_CHANNEL)
  assert.equal(typeof route.handler, 'function')

  connection = {
    rpc: {
      handle(channel) {
        connectionChannel = channel
        return () => {}
      },
    },
  }
  injectCallback()
  assert.equal(connectionChannel, RPC_CHANNEL)
  assert.equal(routeDisposed, true, 'the fallback route is removed once Connection takes over')
  stop()
})
