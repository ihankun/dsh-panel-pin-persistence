/**
 * Host half of the panel pin persistence bundle.
 *
 * The plugin is browser presentation only: the sidebar's pin store lives in
 * the Web client. This empty plugin exists so the profile has a Host entry
 * whose package metadata also supplies the browser bundle.
 */

/** Cordis plugin label for the empty Host row. */
export const name = 'panel-pin-persistence'

/** Host plugin body: this bundle contributes browser presentation only. */
export function apply() {}
