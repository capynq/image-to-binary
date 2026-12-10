import { DEFAULT_SETTINGS } from './processing/types'
import type { StartupSource } from './startupSource'

/**
 * The look the Load demo picture is shown in, chosen for it alone: a 5 px cell keeps the crest,
 * the spray and Fuji of the print, and source colour keeps the dark navy and the pale sea apart,
 * which monochrome at the default 12 px cell turns into an unreadable field of one colour. The
 * divider sits mid-picture. Steadiness stays at the studio default; a still ignores it.
 */
export const DEMO_PRESET: Pick<StartupSource, 'settings' | 'view' | 'split'> = Object.freeze({
  view: 'split',
  split: 50,
  settings: Object.freeze({
    ...DEFAULT_SETTINGS,
    cellSize: 5,
    fontSize: 8,
    colorMode: 'source',
  }),
})
