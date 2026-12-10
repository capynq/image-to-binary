import { DEFAULT_SETTINGS } from './processing/types'
import type { StartupSource } from './startupSource'

/**
 * The animated demo the browser studio opens at startup, in a look chosen for it alone: the finest
 * cell keeps the small kitten of the closing wide shot, source colour keeps the fog and the dark
 * figures apart, and the divider crosses the kitten and the swordsman rather than the empty fog.
 * It keeps the studio's default steadiness, so the fog does not shimmer from frame to frame.
 */
export const STARTUP_DEMO: StartupSource = Object.freeze({
  url: '/demo/kitten-knight.gif',
  name: 'kitten-knight.gif',
  type: 'image/gif',
  width: 400,
  height: 300,
  view: 'split',
  split: 46,
  settings: Object.freeze({
    ...DEFAULT_SETTINGS,
    cellSize: 5,
    fontSize: 14,
    colorMode: 'source',
  }),
})
