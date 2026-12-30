import test from 'node:test'
import assert from 'node:assert/strict'
import { promises as fs } from 'node:fs'

const source = await fs.readFile(new URL('../client.js', import.meta.url), 'utf8')

function loadClientModule() {
  let entry = null
  const fakeWindow = { __ModuleLoader__: { load(value) { entry = value } } }
  new Function('window', source)(fakeWindow)
  assert.ok(entry, 'client module registers itself')
  return entry
}

function createReactStub() {
  return {
    Fragment: 'Fragment',
    createElement(type, props, ...children) {
      return { type, props: props || {}, children }
    },
    useState() { return [] },
    useEffect() {},
    useMemo() {},
    useRef() {},
    useCallback() {},
  }
}

function createLocale() {
  const dictionaries = {}
  let language = 'zh'
  return {
    setLanguage(next) { language = next },
    register(namespace, values) {
      dictionaries[namespace] = values
      return () => {}
    },
    bind(namespace) {
      return key => {
        const pack = dictionaries[namespace] || {}
        const current = pack[language] || {}
        const english = pack.en || {}
        return current[key] || english[key] || key
      }
    },
  }
}

function createSlots() {
  const injected = []
  const registrations = []
  return {
    injected,
    registrations,
    slots: {
      inject(name, callback) {
        injected.push(name)
        callback()
        return () => {}
      },
      register(options, component) {
        registrations.push({ options, component })
        return () => {}
      },
    },
  }
}

test('client module registers the sidebar panel, main page, and bundle shortcut', async (t) => {
  const entry = loadClientModule()
  assert.equal(entry.id, '@local/dsh-organized-memory')
  const react = createReactStub()
  const mod = entry.factory(name => {
    if (name === 'react') return react
    throw new Error(`unexpected require ${name}`)
  })
  assert.deepEqual(mod.inject, ['slots', 'locale'])

  const previousDocument = globalThis.document
  globalThis.document = {
    hidden: false,
    getElementById() { return null },
    createElement() { return { parentNode: null, id: '', textContent: '' } },
    head: { appendChild() {} },
  }
  t.after(() => {
    if (previousDocument === undefined) delete globalThis.document
    else globalThis.document = previousDocument
  })

  const locale = createLocale()
  const slotRuntime = createSlots()
  const layout = { selectedPanel: null, selectPanel(id) { this.selectedPanel = id } }
  const effects = []
  const ctx = {
    effect(fn) {
      const cleanup = fn()
      effects.push(cleanup)
      return cleanup
    },
    locale,
    slots: slotRuntime.slots,
    get(name) {
      if (name === 'layout') return layout
      return undefined
    },
  }
  mod.apply(ctx)

  assert.deepEqual(slotRuntime.injected, ['sidebar.panellist', 'main', 'plugins.bundle.config'])
  const nav = slotRuntime.registrations.find(reg => reg.options.name === 'sidebar.panellist')
  const main = slotRuntime.registrations.find(reg => reg.options.name === 'main')
  const bundle = slotRuntime.registrations.find(reg => reg.options.name === 'plugins.bundle.config')
  assert.ok(nav && main && bundle)
  assert.equal(nav.options.id, 'organized-memory')
  assert.equal(main.options.key, 'organized-memory')
  assert.equal(bundle.options.key, '@local/dsh-organized-memory')
  assert.equal(typeof nav.component, 'function')
  assert.equal(typeof main.component, 'function')
  assert.equal(nav.options.label(), '记忆')
  locale.setLanguage('en')
  assert.equal(nav.options.label(), 'Memory')

  const card = bundle.component()
  function findButtons(node) {
    const found = []
    if (!node || typeof node !== 'object') return found
    if (node.type === 'button') found.push(node)
    for (const child of node.children || []) found.push(...findButtons(child))
    return found
  }
  const buttons = findButtons(card)
  assert.equal(buttons.length, 1)
  buttons[0].props.onClick()
  assert.equal(layout.selectedPanel, 'organized-memory')

  for (const cleanup of effects) if (typeof cleanup === 'function') cleanup()
})

test('client RPC uses the Connection channel and falls back to the same-origin route', async (t) => {
  const entry = loadClientModule()
  const mod = entry.factory(name => {
    if (name === 'react') return createReactStub()
    throw new Error(`unexpected require ${name}`)
  })
  const { createRpc } = mod.__test

  const connectionCtx = {
    get(name) {
      if (name === 'connection') {
        return {
          rpc: {
            async call(channel, method, payload) {
              return { ok: true, value: { channel, method, payload } }
            },
          },
        }
      }
      return undefined
    },
  }
  const connectionValue = await createRpc(connectionCtx)('snapshot', { probe: true })
  assert.deepEqual(connectionValue, { channel: '/organized-memory', method: 'snapshot', payload: { probe: true } })

  const failingCtx = {
    get(name) {
      if (name === 'connection') {
        return { rpc: { async call() { return { ok: false, error: { code: 'SECRET_DETECTED', message: 'refused' } } } } }
      }
      return undefined
    },
  }
  await assert.rejects(
    () => createRpc(failingCtx)('save', {}),
    error => error.code === 'SECRET_DETECTED' && /refused/.test(error.message),
  )

  const previousFetch = globalThis.fetch
  let request = null
  globalThis.fetch = async (url, init) => {
    request = { url, init, body: JSON.parse(init.body) }
    return {
      ok: true,
      async json() {
        return { type: 'server-response', rpcId: 'id', result: { ok: true, value: { revision: 3 } } }
      },
    }
  }
  t.after(() => { globalThis.fetch = previousFetch })
  const fallbackCtx = { get() { return undefined } }
  const fallbackValue = await createRpc(fallbackCtx)('version', { since: 1 })
  assert.deepEqual(fallbackValue, { revision: 3 })
  assert.equal(request.url, '/organized-memory/version')
  assert.equal(request.init.method, 'POST')
  assert.equal(request.init.credentials, 'same-origin')
  assert.equal(request.body.type, 'client-request')
  assert.equal(request.body.method, 'version')
  assert.deepEqual(request.body.payload, { since: 1 })
})

test('client paints the four tiers with distinct theme colors on badges, card edges, and stars', () => {
  assert.match(source, /--om-tier-temporary:var\(--dsw-alias-state-warn-primary\)/)
  assert.match(source, /--om-tier-longterm:var\(--dsw-alias-brand-primary\)/)
  assert.match(source, /--om-tier-important:var\(--dsw-alias-state-success-primary\)/)
  assert.match(source, /--om-tier-permanent:color-mix\(/)
  for (const tier of ['temporary', 'longterm', 'important', 'permanent']) {
    assert.ok(source.includes(`.om-tier[data-tier="${tier}"]`), `tier badge color for ${tier}`)
    assert.ok(source.includes(`.om-card[data-tier="${tier}"]`), `card edge color for ${tier}`)
    assert.ok(source.includes(`.om-star[data-tier="${tier}"]`), `star color for ${tier}`)
  }
  assert.ok(source.includes("'data-tier': star.tier"), 'stars carry their tier color attribute')
  assert.ok(source.includes("'data-tier': tierOf(entry)"), 'cards carry their tier color attribute')
})

test('star map opens full details beside the map when a star is selected', () => {
  assert.ok(source.includes("className: 'om-starmap-body'"))
  assert.ok(source.includes("className: 'om-star-detail', ref: detailRef"))
  assert.ok(source.includes("'aria-live': 'polite'"))
  assert.ok(source.includes('om-star-detail-kicker'))
  assert.ok(source.includes("t('card.updated') + ' ' + formatTime(entry.updatedAt)"))
  assert.ok(source.includes("t('star.hint')"))
  assert.ok(source.includes('Click a star to open its full details beside the map; the whole page scrolls so the star map and details can both expand fully.'))
})

test('memory page scrolls as a whole so the star map and detail fully expand', () => {
  assert.ok(source.includes('const STAR_MAP_HEIGHT = 800'))
  assert.ok(source.includes('max-height:800px'))
  assert.ok(source.includes('height:100%;min-height:0;overflow-y:auto'))
  assert.ok(source.includes('scrollbar-gutter:stable'))
  assert.ok(source.includes('.om-page::-webkit-scrollbar'))
  assert.ok(!source.includes('om-star-detail-scroll'))
  assert.ok(!source.includes('max-height:min(78vh,760px)'))
  assert.ok(source.includes("className: 'om-star-detail-body'"))
})

test('client display helpers parse tags, filter, sort, format times, and merge defaults', () => {
  const entry = loadClientModule()
  const mod = entry.factory(name => {
    if (name === 'react') return createReactStub()
    throw new Error(`unexpected require ${name}`)
  })
  const {
    parseTags, filterEntries, formatTime, mergeDefaults, localizedError,
    tierOf, retentionNow, isDue, buildStarMap,
  } = mod.__test

  assert.deepEqual(parseTags('偏好, 工具，偏好\n 语言 '), ['偏好', '工具', '语言'])
  assert.deepEqual(parseTags(''), [])

  const entries = [
    { id: 'a', category: 'preference', title: '回复风格', content: '简洁直接', tags: ['风格'], tier: 'permanent', updatedAt: '2026-01-02T00:00:00.000Z' },
    { id: 'b', category: 'project', title: '记忆插件', content: '开发跨会话记忆', tags: ['plugin'], tier: 'temporary', updatedAt: '2026-01-03T00:00:00.000Z' },
    { id: 'c', category: 'knowledge', title: 'PowerShell', content: 'shell 命令', tags: ['shell'], tier: 'important', updatedAt: '2026-01-01T00:00:00.000Z' },
  ]
  assert.deepEqual(filterEntries(entries, { query: '简洁' }).map(entry => entry.id), ['a'])
  assert.deepEqual(filterEntries(entries, { category: 'project' }).map(entry => entry.id), ['b'])
  assert.deepEqual(filterEntries(entries, { tier: 'temporary' }).map(entry => entry.id), ['b'])
  assert.deepEqual(filterEntries(entries, { sort: 'importance' }).map(entry => entry.id), ['a', 'c', 'b'])
  assert.deepEqual(filterEntries(entries, { sort: 'updated' }).map(entry => entry.id), ['b', 'a', 'c'])
  assert.match(formatTime('2026-12-29T04:07:23.554Z'), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/)

  const target = {
    id: 'target', category: 'project', title: '目标', content: '共享内容', tags: ['tool'], tier: 'temporary',
  }
  const duplicate = {
    id: 'dup', category: 'knowledge', title: '重复', content: '共享内容', tags: ['TOOL', '编辑器'], tier: 'permanent',
  }
  const draft = mergeDefaults(target, [target, duplicate])
  assert.equal(draft.title, '目标')
  assert.equal(draft.category, 'project')
  assert.equal(draft.content, '共享内容')
  assert.equal(draft.tags, 'tool, 编辑器')
  assert.equal(draft.tier, 'permanent', 'merging keeps the highest tier')

  assert.equal(tierOf({ tier: 'important' }), 'important')
  assert.equal(tierOf({ importance: 5 }), 'permanent', 'legacy importance still maps for display')
  const nowMs = Date.parse('2026-01-07T00:00:00.000Z')
  const old = { tier: 'temporary', lastReviewedAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }
  assert.ok(Math.abs(retentionNow(old, nowMs) - Math.exp(-6 / 2)) < 1e-9)
  assert.equal(isDue({ tier: 'permanent', nextReviewAt: null }, nowMs), false)
  const starEntries = [
    { ...old, id: 's1', category: 'identity', title: '甲', content: 'a', tags: [], review: { stabilityDays: 2, due: false } },
    { id: 's2', category: 'preference', title: '乙', content: 'b', tags: [], tier: 'longterm', updatedAt: '2026-01-01T00:00:00.000Z', review: { stabilityDays: 14, due: true } },
    { id: 's3', category: 'knowledge', title: '丙', content: 'c', tags: [], tier: 'important', updatedAt: '2026-01-01T00:00:00.000Z', review: { stabilityDays: 30, due: false } },
  ]
  const starMap = buildStarMap(starEntries, nowMs)
  assert.equal(starMap.total, 3)
  assert.equal(starMap.shown, 3)
  assert.equal(starMap.stars.length, 3)
  assert.equal(starMap.groups.length, 3)
  assert.equal(starMap.stars.find(star => star.entry.id === 's1').retention < 0.1, true)
  assert.equal(starMap.stars.find(star => star.entry.id === 's2').due, true)

  const identity = key => key
  assert.equal(localizedError({ code: 'SECRET_DETECTED', message: 'english only' }, identity), 'error.secret')
  assert.equal(localizedError({ code: 'CONFLICT', message: 'conflict' }, identity), 'error.conflict')
  assert.equal(localizedError({ code: 'SOMETHING_ELSE', message: 'raw message' }, identity), 'raw message')
  assert.equal(localizedError({}, identity), 'error.unknown')
})
