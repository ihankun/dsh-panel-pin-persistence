# dsh-panel-pin-persistence

Sidebar panel pin persistence for DeepSeek Harness: unpinning a panel from the left sidebar survives app restarts, plugin reloads, and HMR. The core keeps the sidebar's pin state in memory, so every restart starts from "everything pinned"; this plugin records the sidebar's own pin state and replays it when the sidebar registers. It adds no UI of its own.

English | [中文](README.zh.md)

Requires DeepSeek Harness 0.2.3-alpha.3 or newer.

## Install

Install the package through the Plugins page or `dsh plugin install` from its npm or Git source. The package's `cordis.patch.yml` inserts the Host row, and the Web client serves the `./client` bundle from the same package; `lib/` ships ready-made, so no build step is needed.

## How it works

- The plugin reads the sidebar registration the UI renders through the public slot ledger (`ctx.slots.entriesOfSlot('sidebar')`) and calls the owner's `inject` face, which exposes the same `setPinned` mutation and `hooks.entryPins` observable the sidebar UI consumes.
- On bind it replays the stored unpinned panel ids through `setPinned(id, false)`; every later change, from the row unpin button or the More menu, is written back to `localStorage`.
- When the sidebar already holds unpinned panels at bind time (the plugin was enabled mid-run), the live state is newer than storage and is adopted; stored values never overwrite newer UI state.
- A slot-ledger subscription rebinding: when the sidebar reloads (HMR or plugin restart), the fresh store is restored from storage again.
- Every failure is contained: malformed storage reads as empty, an unreadable or unsupported sidebar face leaves the plugin inactive with a console note, and storage write failures keep the in-memory state.

## Storage

The key is `dsh.slot.manual-order.sidebar.panellist.v1` with content `{"unpinned":["<panel id>",…]}`. This is the key the core wrote while pin persistence still lived there; the core ignores it today, so the plugin owns it, and a value left by an older release still restores. The fixed Plugins panel cannot be stored or unpinned. Web keeps the value per origin, so changing the Web port starts fresh; Desktop stores it under the stable `dsh-app://app` origin, so it survives app restarts.

## Limitations

- The sidebar's inject face is a public ledger read but not a documented cross-plugin API; a future core change to that face makes the plugin no-op (detected and logged, never a crash).
- Open tabs do not sync pin changes with each other; the last write wins on the next bind.

## Verify

1. Unpin a panel from the sidebar (the hover pin button) or through the More menu.
2. Quit and reopen the app: the panel stays unpinned and reachable in More.
3. Pin it back, restart, and confirm it is visible again.
4. Corrupt the stored value to any non-`{"unpinned":string[]}` JSON: the app starts with every panel pinned and no error.
5. Disable the plugin: behavior returns to the core's reset-on-restart.

## Development

`node --test tests/persistence.test.mjs` runs the behavior suite against doubles of the slot ledger, the sidebar pin store, and `localStorage`.

## License

MIT
