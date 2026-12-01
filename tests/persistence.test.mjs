/** Behavior tests for the panel pin persistence plugin; run with `node --test tests/persistence.test.mjs`. */
import test from 'node:test'
import assert from 'node:assert/strict'

/** Storage key the plugin owns (the legacy core key). */
const KEY = 'dsh.slot.manual-order.sidebar.panellist.v1'

/** In-memory localStorage double. */
class FakeStorage {
  #map = new Map()
  getItem(key) { return this.#map.has(key) ? this.#map.get(key) : null }
  setItem(key, value) { this.#map.set(key, String(value)) }
}

/**
 * Double of the sidebar's in-memory pin store (core `panel-pins.ts` semantics:
 * the fixed `plugins` panel is ignored, and a repeated choice does not republish).
 */
function createPinStore(initial = []) {
  let unpinned = [...initial]
  const listeners = new Set()
  return {
    pins: {
      getSnapshot: () => unpinned,
      subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener) } },
    },
    setPinned(id, pinned) {
      if (id === 'plugins' || pinned !== unpinned.includes(id)) return
      unpinned = pinned ? unpinned.filter(entry => entry !== id) : [...unpinned, id]
      for (const listener of [...listeners]) listener()
    },
  }
}

/**
 * Minimal slot ledger double: one single-cell `sidebar` registration, with the
 * microtask-batched notification the real ledger uses.
 */
function createSlots() {
  const listeners = new Set()
  const slots = {
    listeners,
    registration: undefined,
    /** Register (or replace) the sidebar registration around one pin store. */
    register(store, face = () => ({ setPinned: store.setPinned, hooks: { entryPins: store.pins } })) {
      slots.registration = { store, inject: face }
      notify()
    },
    unregister() { slots.registration = undefined; notify() },
    entriesOfSlot: () => slots.registration === undefined ? [] : [slots.registration],
    subscribe: (_key, fn) => { listeners.add(fn); return () => { listeners.delete(fn) } },
  }
  function notify() { queueMicrotask(() => { for (const fn of [...listeners]) fn() }) }
  return slots
}

/** Install the browser doubles (`window.__ModuleLoader__` capture and localStorage) before any import. */
function setupBrowser(t) {
  const loaded = []
  globalThis.window = { __ModuleLoader__: { load: spec => { loaded.push(spec) } } }
  globalThis.localStorage = new FakeStorage()
  t.after(() => { delete globalThis.window; delete globalThis.localStorage })
  return loaded
}

/** Silence console while recording warnings and errors for assertions. */
function captureConsole(t) {
  const entries = []
  const originals = {}
  for (const method of ['warn', 'error', 'info']) {
    originals[method] = console[method]
    console[method] = (...args) => { entries.push({ method, args }) }
  }
  t.after(() => { Object.assign(console, originals) })
  return entries
}

/**
 * Evaluate the bundle fresh (the query import bypasses the ESM module cache),
 * capture its registration, and return the plugin object.
 */
async function loadPlugin(t, caseId, loaded) {
  await import(`../lib/client.js?case=${caseId}`)
  assert.equal(loaded.length, 1)
  assert.equal(loaded[0].id, 'dsh-panel-pin-persistence')
  const plugin = loaded[0].factory()
  assert.equal(plugin.name, 'panel-pin-persistence')
  assert.deepEqual(plugin.inject, ['slots'])
  return plugin
}

/** Run `apply` against a double context and collect the effect teardowns. */
function installPlugin(plugin, slots) {
  const teardowns = []
  const ctx = {
    effect(fn, label) { teardowns.push({ teardown: fn(), label }); return () => {} },
    slots,
  }
  plugin.apply(ctx)
  return { ctx, teardowns }
}

/** Await one microtask turn so a batched ledger notification has run. */
async function settle() { await new Promise(resolve => { queueMicrotask(resolve) }) }

const stored = ids => globalThis.localStorage.setItem(KEY, JSON.stringify({ unpinned: ids }))
const storedRaw = raw => globalThis.localStorage.setItem(KEY, raw)
const readStored = () => JSON.parse(globalThis.localStorage.getItem(KEY) ?? 'null')

test('restores stored ids when the sidebar registers after the plugin', async t => {
  captureConsole(t)
  const loaded = setupBrowser(t)
  stored(['market', 'schedules'])
  const plugin = await loadPlugin(t, 1, loaded)
  const slots = createSlots()
  installPlugin(plugin, slots)
  const store = createPinStore()
  slots.register(store)
  await settle()
  assert.deepEqual(store.pins.getSnapshot(), ['market', 'schedules'])
  // Restoring publishes nothing new, so storage stays unchanged.
  assert.deepEqual(readStored(), { unpinned: ['market', 'schedules'] })
})

test('binds immediately when the sidebar is already registered and persists later changes', async t => {
  captureConsole(t)
  const loaded = setupBrowser(t)
  stored(['market'])
  const plugin = await loadPlugin(t, 2, loaded)
  const slots = createSlots()
  const store = createPinStore()
  slots.register(store)
  installPlugin(plugin, slots)
  assert.deepEqual(store.pins.getSnapshot(), ['market'])
  store.setPinned('notes', false)
  assert.deepEqual(readStored(), { unpinned: ['market', 'notes'] })
  store.setPinned('market', true)
  assert.deepEqual(readStored(), { unpinned: ['notes'] })
})

test('malformed storage reads as empty and does not block later writes', async t => {
  const entries = captureConsole(t)
  const loaded = setupBrowser(t)
  storedRaw('not json')
  const plugin = await loadPlugin(t, 3, loaded)
  const slots = createSlots()
  installPlugin(plugin, slots)
  const store = createPinStore()
  slots.register(store)
  await settle()
  assert.deepEqual(store.pins.getSnapshot(), [])
  assert.ok(entries.some(entry => entry.method === 'warn'))
  store.setPinned('market', false)
  assert.deepEqual(readStored(), { unpinned: ['market'] })
})

test('wrong stored shape reads as empty without a warning', async t => {
  const entries = captureConsole(t)
  const loaded = setupBrowser(t)
  storedRaw('{"unpinned":["a",1]}')
  const plugin = await loadPlugin(t, 4, loaded)
  const slots = createSlots()
  installPlugin(plugin, slots)
  const store = createPinStore()
  slots.register(store)
  await settle()
  assert.deepEqual(store.pins.getSnapshot(), [])
  assert.ok(!entries.some(entry => entry.method === 'warn' || entry.method === 'error'))
})

test('ignores the fixed plugins panel and unknown ids, deduplicates, and normalizes on the next change', async t => {
  captureConsole(t)
  const loaded = setupBrowser(t)
  stored(['plugins', 'market', 'market', 'removed-plugin'])
  const plugin = await loadPlugin(t, 5, loaded)
  const slots = createSlots()
  installPlugin(plugin, slots)
  const store = createPinStore()
  slots.register(store)
  await settle()
  assert.deepEqual(store.pins.getSnapshot(), ['market', 'removed-plugin'])
  store.setPinned('notes', false)
  assert.deepEqual(readStored(), { unpinned: ['market', 'removed-plugin', 'notes'] })
})

test('adopts a non-empty live store over stale storage instead of clobbering it', async t => {
  captureConsole(t)
  const loaded = setupBrowser(t)
  stored(['stale-id'])
  const plugin = await loadPlugin(t, 6, loaded)
  const slots = createSlots()
  installPlugin(plugin, slots)
  const store = createPinStore(['market'])
  slots.register(store)
  await settle()
  assert.deepEqual(store.pins.getSnapshot(), ['market'])
  assert.deepEqual(readStored(), { unpinned: ['market'] })
})

test('rebinds when the registration is replaced, restoring the fresh store and detaching the old one', async t => {
  captureConsole(t)
  const loaded = setupBrowser(t)
  const plugin = await loadPlugin(t, 7, loaded)
  const slots = createSlots()
  installPlugin(plugin, slots)
  const first = createPinStore()
  slots.register(first)
  await settle()
  first.setPinned('a', false)
  assert.deepEqual(readStored(), { unpinned: ['a'] })
  slots.unregister()
  const second = createPinStore()
  slots.register(second)
  await settle()
  assert.deepEqual(second.pins.getSnapshot(), ['a'])
  // The first store's subscription is gone: changing it writes nothing.
  first.setPinned('b', false)
  assert.deepEqual(readStored(), { unpinned: ['a'] })
  second.setPinned('c', false)
  assert.deepEqual(readStored(), { unpinned: ['a', 'c'] })
})

test('teardown stops persistence and an in-flight ledger notification rebinds nothing', async t => {
  captureConsole(t)
  const loaded = setupBrowser(t)
  stored(['a'])
  const plugin = await loadPlugin(t, 8, loaded)
  const slots = createSlots()
  const { teardowns } = installPlugin(plugin, slots)
  const store = createPinStore()
  slots.register(store)
  await settle()
  assert.deepEqual(store.pins.getSnapshot(), ['a'])
  // A notification already in flight when teardown runs must not rebind afterwards.
  const inFlight = [...slots.listeners]
  teardowns[0].teardown()
  store.setPinned('b', false)
  assert.deepEqual(readStored(), { unpinned: ['a'] })
  for (const fn of inFlight) fn()
  const second = createPinStore()
  slots.register(second)
  await settle()
  assert.deepEqual(second.pins.getSnapshot(), [])
  assert.deepEqual(readStored(), { unpinned: ['a'] })
})

test('an unsupported sidebar face leaves the plugin inactive and a later valid registration binds', async t => {
  const entries = captureConsole(t)
  const loaded = setupBrowser(t)
  stored(['a'])
  const plugin = await loadPlugin(t, 9, loaded)
  const slots = createSlots()
  installPlugin(plugin, slots)
  slots.register(createPinStore(), () => ({}))
  await settle()
  assert.ok(entries.some(entry => entry.method === 'info'))
  const real = createPinStore()
  slots.register(real)
  await settle()
  assert.deepEqual(real.pins.getSnapshot(), ['a'])
})

test('a throwing inject face is contained and a later valid registration binds', async t => {
  const entries = captureConsole(t)
  const loaded = setupBrowser(t)
  stored(['a'])
  const plugin = await loadPlugin(t, 10, loaded)
  const slots = createSlots()
  installPlugin(plugin, slots)
  slots.register(createPinStore(), () => { throw new Error('face unavailable') })
  await settle()
  assert.ok(entries.some(entry => entry.method === 'warn'))
  const real = createPinStore()
  slots.register(real)
  await settle()
  assert.deepEqual(real.pins.getSnapshot(), ['a'])
})
