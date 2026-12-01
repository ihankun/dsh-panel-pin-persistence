/**
 * Browser half of the panel pin persistence plugin.
 *
 * The core keeps the sidebar's panel pin state in memory inside
 * `@deepseek-ai/dsh-client-ui-sidebar`, so every app restart starts from
 * "everything pinned". This plugin drives the sidebar owner's own pin state
 * through the public slot ledger: the `sidebar` registration's `inject`
 * business face exposes the same `setPinned` mutation and `hooks.entryPins`
 * observable the sidebar UI consumes. On bind the stored unpinned panel ids
 * are replayed through `setPinned(id, false)`; every later change is written
 * back to `localStorage`, so the choice survives restarts, plugin reloads,
 * and HMR. The plugin adds no UI of its own.
 *
 * The inject face is a public ledger read (`ctx.slots.entriesOfSlot`) but not
 * a documented cross-plugin API: a registration without the pin members (a
 * different occupant, or a future core change) leaves the plugin inactive
 * without touching the sidebar, and every failure is contained and logged.
 */
;(() => {
  /** Diagnostic prefix for every message this bundle logs. */
  const LOG = 'dsh-panel-pin-persistence'
  /**
   * localStorage key. This is the key the core wrote while sidebar pin
   * persistence still lived there; the core ignores it today, so this plugin
   * owns it and a value left by an older release still restores.
   */
  const STORAGE_KEY = 'dsh.slot.manual-order.sidebar.panellist.v1'

  /**
   * Read the stored unpinned panel ids. Anything malformed — unparsable JSON,
   * a non-object value, a missing or non-string-array `unpinned` — reads as
   * none, so corrupted storage cannot break the sidebar.
   * @returns the deduplicated stored panel ids.
   */
  function readStoredIds() {
    try {
      const raw = globalThis.localStorage?.getItem(STORAGE_KEY)
      if (typeof raw !== 'string') return []
      const value = JSON.parse(raw)
      if (typeof value !== 'object' || value === null || Array.isArray(value)) return []
      const { unpinned } = value
      if (!Array.isArray(unpinned) || !unpinned.every(id => typeof id === 'string')) return []
      return [...new Set(unpinned)]
    } catch (error) {
      // Read failures (quota, security policy, parse) only disable restore, never the plugin.
      console.warn(`[${LOG}] stored panel pins are unreadable; starting with every panel pinned`, error)
      return []
    }
  }

  /**
   * Store one unpinned panel id list. A write failure keeps the in-memory
   * state; persistence resumes with the next successful write.
   * @param ids - the current unpinned panel ids.
   */
  function writeStoredIds(ids) {
    try {
      globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify({ unpinned: ids }))
    } catch (error) {
      console.warn(`[${LOG}] panel pins could not be stored`, error)
    }
  }

  /**
   * Read one sidebar registration's pin face. The face is the owner's inject
   * business face; anything without the pin members reads as unsupported.
   * @param entry - the sidebar slot's live registration, or undefined while none is live.
   * @returns the pin mutation and unpinned observable, or null when unsupported.
   */
  function readPinFace(entry) {
    if (entry === undefined || typeof entry.inject !== 'function') return null
    let face
    try {
      face = entry.inject()
    } catch (error) {
      console.warn(`[${LOG}] reading the sidebar pin face failed`, error)
      return null
    }
    const setPinned = face?.setPinned
    const pins = face?.hooks?.entryPins
    if (typeof setPinned !== 'function') return null
    if (pins === null || typeof pins !== 'object'
      || typeof pins.getSnapshot !== 'function' || typeof pins.subscribe !== 'function') return null
    return { setPinned, pins }
  }

  window.__ModuleLoader__.load({
    id: 'dsh-panel-pin-persistence',
    factory: () => ({
      name: 'panel-pin-persistence',
      inject: ['slots'],
      /**
       * Track the sidebar registration the UI renders and keep storage in step
       * with its pin state.
       * @param ctx - client context carrying the slot ledger.
       */
      apply(ctx) {
        /** The bound sidebar registration and its pins unsubscribe; null while unbound. */
        let bound = null
        /** False once this plugin's own teardown started; ledger callbacks then rebind nothing. */
        let active = true
        /** Whether the "sidebar without a pin face" warning already fired; the condition repeats per mutation. */
        let unsupportedWarned = false

        /**
         * Point persistence at the sidebar registration the UI renders.
         * Ledger notifications batch per mutation, so this runs after every
         * sidebar register, dispose, and reload; entry identity decides
         * whether anything changes.
         */
        const bind = () => {
          if (!active) return
          const entry = ctx.slots.entriesOfSlot('sidebar')[0]
          if (entry === bound?.entry) return
          if (bound !== null) { bound.disposePins(); bound = null }
          if (entry === undefined) return
          const face = readPinFace(entry)
          if (face === null) {
            if (!unsupportedWarned) {
              unsupportedWarned = true
              console.info(`[${LOG}] the live sidebar registration exposes no pin face; persistence stays inactive`)
            }
            return
          }
          if (face.pins.getSnapshot().length > 0) {
            // The sidebar already holds unpinned panels (the plugin was enabled
            // mid-run): the live state is newer than storage, so adopt it.
            writeStoredIds(face.pins.getSnapshot())
          } else {
            try {
              for (const id of readStoredIds()) face.setPinned(id, false)
            } catch (error) {
              // A failed restore must not subscribe: the next change would
              // overwrite the stored list with the partially restored state.
              console.error(`[${LOG}] restoring stored panel pins failed; persistence stays off for this registration`, error)
              return
            }
          }
          bound = {
            entry,
            disposePins: face.pins.subscribe(() => { writeStoredIds(face.pins.getSnapshot()) }),
          }
        }

        ctx.effect(() => {
          bind()
          const unsubscribeLedger = ctx.slots.subscribe('sidebar', bind)
          return () => {
            active = false
            unsubscribeLedger()
            if (bound !== null) { bound.disposePins(); bound = null }
          }
        }, 'panel-pin-persistence: sidebar registration')
      },
    }),
  })
})()
