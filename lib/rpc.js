/**
 * Host side of the browser <-> Host RPC channel for the memory page.
 *
 * The same store that serves the `memory` tool powers these endpoints, so the
 * UI, the tool, and the digest always agree. The preferred carrier is the
 * authenticated Connection RPC channel; when no Connection service exists in
 * the composition, a same-origin/loopback guarded prefix route is used instead.
 */
import { MemoryError } from './store.js'

export const RPC_CHANNEL = '/organized-memory'

function safeLog(log, level, ...args) {
  try {
    const fn = log?.[level]
    if (typeof fn === 'function') fn(...args)
  } catch {}
}

function serviceOf(ctx, name) {
  if (!ctx) return null
  try {
    const viaGet = typeof ctx.get === 'function' ? ctx.get(name) : undefined
    if (viaGet !== null && viaGet !== undefined) return viaGet
  } catch {}
  try {
    const viaProperty = ctx[name]
    if (viaProperty !== null && viaProperty !== undefined) return viaProperty
  } catch {}
  return null
}

/**
 * Build the endpoint table over one store. Every method returns the canonical
 * UI payload; failures throw and are mapped by the transport handler.
 * @param {ReturnType<import('./store.js').createMemoryStore>} store
 */
export function createMemoryEndpoints(store) {
  const requireId = payload => {
    if (typeof payload.id !== 'string' || !payload.id.trim()) {
      throw new MemoryError('"id" is required', 'INVALID_INPUT')
    }
    return payload.id
  }
  return {
    async snapshot() {
      await store.load()
      await store.maintain()
      const nowMs = Date.now()
      return {
        entries: store.snapshot().map(entry => ({ ...entry, review: store.reviewInfo(entry, nowMs) })),
        stats: store.stats(),
      }
    },
    async version() {
      await store.load()
      await store.maintain()
      const stats = store.stats()
      return {
        revision: stats.revision,
        updatedAt: stats.updatedAt,
        count: stats.count,
        dueCount: stats.dueCount,
      }
    },
    async save(payload) {
      await store.load()
      await store.maintain()
      const result = await store.save({
        id: payload.id,
        category: payload.category,
        title: payload.title,
        content: payload.content,
        tags: payload.tags,
        tier: payload.tier,
        importance: payload.importance,
        expectedUpdatedAt: payload.expectedUpdatedAt,
      }, undefined)
      return {
        entry: result.entry,
        created: result.created,
        tidyMerged: result.tidyMerged || 0,
        compressed: result.compressed || 0,
        stats: store.stats(),
      }
    },
    async tidy() {
      await store.load()
      const curve = await store.maintain()
      const result = await store.tidy()
      return {
        merged: result.merged || 0,
        compressed: result.compressed || 0,
        groups: result.groups || 0,
        forgotten: curve.forgotten || 0,
        demoted: curve.demoted || 0,
        remaining: result.remaining,
        stats: store.stats(),
      }
    },
    async delete(payload) {
      await store.load()
      await store.maintain()
      const result = await store.remove(requireId(payload))
      return { removed: result.removed, remaining: result.remaining, stats: store.stats() }
    },
    async merge(payload) {
      await store.load()
      await store.maintain()
      const result = await store.merge({
        id: requireId(payload),
        mergeIds: payload.mergeIds,
        title: payload.title,
        content: payload.content,
        category: payload.category,
        tags: payload.tags,
        tier: payload.tier,
        importance: payload.importance,
        expectedUpdatedAt: payload.expectedUpdatedAt,
      })
      return {
        entry: result.entry,
        mergedIds: result.mergedIds,
        remaining: result.remaining,
        tidyMerged: result.tidyMerged || 0,
        compressed: result.compressed || 0,
        stats: store.stats(),
      }
    },
  }
}

/**
 * Create the Connection-RPC handler envelope. The returned function never
 * throws or rejects; every outcome is `{ ok: true, value }` or `{ ok: false, error }`.
 * @param {ReturnType<import('./store.js').createMemoryStore>} store
 * @param {{ warn?: Function }} [log]
 */
export function createMemoryRpcHandler(store, log) {
  const endpoints = createMemoryEndpoints(store)
  return async function handler(endpoint, payload) {
    try {
      if (typeof endpoint !== 'string' || !Object.prototype.hasOwnProperty.call(endpoints, endpoint)) {
        throw new MemoryError(`unknown endpoint "${String(endpoint)}"`, 'BAD_REQUEST')
      }
      const input = payload !== null && typeof payload === 'object' && !Array.isArray(payload) ? payload : {}
      const value = await endpoints[endpoint](input)
      return { ok: true, value: value ?? {} }
    } catch (error) {
      if (error instanceof MemoryError) {
        return { ok: false, error: { code: error.code, message: error.message, details: {} } }
      }
      safeLog(log, 'warn', `organized-memory: UI request failed: ${error?.message ?? String(error)}`)
      return { ok: false, error: { code: 'INTERNAL', message: 'Internal error while handling the memory request', details: {} } }
    }
  }
}

function readJsonBody(request, limitBytes = 1_048_576) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let total = 0
    let settled = false
    const finish = (value, error) => {
      if (settled) return
      settled = true
      if (error) reject(error)
      else resolve(value)
    }
    request.on('data', chunk => {
      const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : chunk
      total += buffer.length
      if (total > limitBytes) {
        finish(null)
        return
      }
      chunks.push(buffer)
    })
    request.on('end', () => {
      try {
        finish(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        finish(null)
      }
    })
    request.on('error', error => finish(null, error))
  })
}

function stripPort(host) {
  if (host.startsWith('[')) {
    const end = host.indexOf(']')
    return end === -1 ? host : host.slice(0, end + 1)
  }
  const colon = host.indexOf(':')
  return colon === -1 ? host : host.slice(0, colon)
}

function normalizeHost(value) {
  return String(value).trim().toLowerCase().replace(/^\[(.*)\]$/, '$1').replace(/\.$/, '')
}

function isLoopbackName(hostname) {
  const name = normalizeHost(hostname)
  if (name === 'localhost' || name === '::1') return true
  if (/^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(name)) return true
  return /^::ffff:127\./.test(name)
}

function isTrustedLocalRequest(request, webServer) {
  const headers = request.headers ?? {}
  const rawHost = String(headers.host ?? '')
  if (rawHost.length === 0) return false
  const hostname = stripPort(rawHost)
  if (!isLoopbackName(hostname)) {
    let bindHost
    try {
      bindHost = webServer.host
    } catch {}
    if (typeof bindHost !== 'string' || normalizeHost(bindHost) !== normalizeHost(hostname)) return false
  }
  const site = String(headers['sec-fetch-site'] ?? '').toLowerCase()
  if (site === 'cross-site') return false
  const origin = headers.origin
  if (typeof origin === 'string' && origin.length > 0) {
    try {
      const parsed = new URL(origin)
      if (normalizeHost(parsed.host) !== normalizeHost(rawHost)) return false
    } catch {
      return false
    }
  }
  return true
}

/** Fallback carrier for profiles without the Connection service. */
function installWebRoute(handler, webServer, log) {
  const route = {
    kind: 'prefix',
    path: RPC_CHANNEL,
    async handler(request, response) {
      try {
        if (request.method !== 'POST') {
          response.writeHead(405, { 'content-type': 'text/plain' })
          response.end('method not allowed')
          return
        }
        if (!isTrustedLocalRequest(request, webServer)) {
          response.writeHead(403, { 'content-type': 'text/plain' })
          response.end('forbidden')
          return
        }
        const contentType = String(request.headers?.['content-type'] ?? '').split(';', 1)[0].trim().toLowerCase()
        if (contentType !== 'application/json') {
          response.writeHead(415, { 'content-type': 'text/plain' })
          response.end('content type must be application/json')
          return
        }
        const body = await readJsonBody(request)
        if (body === null || typeof body !== 'object' || body.type !== 'client-request' || typeof body.method !== 'string') {
          response.writeHead(400, { 'content-type': 'text/plain' })
          response.end('invalid envelope')
          return
        }
        const prefix = `${RPC_CHANNEL}/`
        const pathname = String(request.url ?? '').split('?', 1)[0]
        if (!pathname.startsWith(prefix)) {
          response.writeHead(404, { 'content-type': 'text/plain' })
          response.end('not found')
          return
        }
        let endpoint
        try {
          endpoint = decodeURIComponent(pathname.slice(prefix.length))
        } catch {
          response.writeHead(400, { 'content-type': 'text/plain' })
          response.end('bad endpoint')
          return
        }
        if (!endpoint || endpoint.includes('/') || endpoint === '.' || endpoint === '..') {
          response.writeHead(404, { 'content-type': 'text/plain' })
          response.end('not found')
          return
        }
        const result = await handler(endpoint, body.payload)
        response.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
        response.end(JSON.stringify({ type: 'server-response', rpcId: body.rpcId, result }))
      } catch (error) {
        safeLog(log, 'warn', `organized-memory: fallback RPC route failed: ${error?.message ?? String(error)}`)
        if (!response.headersSent) response.writeHead(500, { 'content-type': 'text/plain' })
        response.end('internal error')
      }
    },
  }
  return webServer.register(route)
}

/**
 * Register the UI channel, preferring the authenticated Connection carrier.
 * Cleanup is owned by the plugin context; the returned function stops the
 * current carrier early (used when the Connection service arrives later).
 * @param {{ ctx: object, store: object, log?: { warn?: Function } }} options
 */
export function installMemoryRpc({ ctx, store, log }) {
  const handler = createMemoryRpcHandler(store, log)
  let dispose = null
  let carrier = 'none'

  const teardown = () => {
    if (dispose === null) return
    const current = dispose
    dispose = null
    carrier = 'none'
    try {
      const result = current()
      if (result !== null && typeof result === 'object' && typeof result.then === 'function') {
        result.catch(() => {})
      }
    } catch {}
  }

  const install = () => {
    if (dispose !== null) return
    const connection = serviceOf(ctx, 'connection')
    if (connection !== null && connection !== undefined
      && typeof connection.rpc?.handle === 'function') {
      try {
        dispose = connection.rpc.handle(RPC_CHANNEL, (endpoint, payload) => handler(endpoint, payload))
        carrier = 'connection'
        return
      } catch (error) {
        safeLog(log, 'warn', `organized-memory: Connection RPC registration failed; trying the Web route: ${error?.message ?? String(error)}`)
      }
    }
    const webServer = serviceOf(ctx, 'webServer')
    if (webServer !== null && webServer !== undefined && typeof webServer.register === 'function') {
      try {
        dispose = installWebRoute(handler, webServer, log)
        carrier = 'webserver'
        return
      } catch (error) {
        safeLog(log, 'warn', `organized-memory: fallback RPC route registration failed: ${error?.message ?? String(error)}`)
      }
    }
    safeLog(log, 'warn', 'organized-memory: no Host RPC carrier available; the memory page cannot load data')
  }

  install()
  // The Connection service may activate after this entry; replace the fallback
  // route with the authenticated channel when it arrives.
  if (typeof ctx.inject === 'function') {
    ctx.inject(['connection'], () => {
      if (carrier === 'connection') return
      teardown()
      install()
    })
  }
  if (typeof ctx.effect === 'function') {
    ctx.effect(() => teardown, 'organized-memory: UI RPC')
  }
  return teardown
}
