export const COMPARE_ROOT = '/compare'
export const MANIFEST_URL = `${COMPARE_ROOT}/manifest.json`
export const SOURCES_DIR = 'sources'
export const STUDIO_URL = '/'
export const GIF_MIME = 'image/gif'
export const GIF_ERRORS = {
  cancelled: 'The GIF load was cancelled.',
  request: 'GIF request failed with status',
  empty: 'The GIF has no frames.',
} as const
export const NUMBER_LOCALE = 'en'

export const BASELINE_VARIANT = 'before'
/** Techniques in display order: a progression of steps, then other styles. */
export const TECHNIQUE_VARIANTS = ['encoding', 'steady', 'smooth', 'contour'] as const
export type TechniqueId = (typeof TECHNIQUE_VARIANTS)[number]
export const DEFAULT_TECHNIQUE: TechniqueId = 'steady'

export interface TechniqueTraits {
  /**
   * True when the variant keeps the baseline's mode, sampling and output size, so ratios against
   * the baseline are fair. Otherwise the page shows the variant's own numbers only.
   */
  readonly likeForLike: boolean
  /** The step this technique's own gain is measured against, shown next to its gain over the baseline. */
  readonly buildsOn: TechniqueId | null
}

export const TECHNIQUE_TRAITS: Readonly<Record<TechniqueId, TechniqueTraits>> = {
  encoding: { likeForLike: true, buildsOn: null },
  steady: { likeForLike: true, buildsOn: 'encoding' },
  smooth: { likeForLike: true, buildsOn: 'encoding' },
  contour: { likeForLike: false, buildsOn: null },
}

export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

/* Browsers show GIF delays of 10 ms or less as 100 ms; decoded durations follow the same rule. */
export const SHORT_DELAY_MAX_MS = 10
export const SHORT_DELAY_FALLBACK_MS = 100
/* One late animation frame never advances playback by more than this. */
export const MAX_TICK_MS = 250

export const FRAME_CACHE_BYTES = 24 * 1024 * 1024
export const BYTES_PER_PIXEL = 4
export const BYTES_PER_KB = 1000

export const SIZE_SAME_PERCENT = 1
export const CHANGE_SAME_RATIO = 1.05
export const SHARE_DECIMALS_BELOW = 0.1
export const FACTOR_DECIMALS_BELOW = 10

export const SPARKLINE_WIDTH = 320
export const SPARKLINE_HEIGHT = 72
export const SPARKLINE_PAD_X = 3
export const SPARKLINE_PAD_Y = 4
export const SPARKLINE_MIN_MAX = 0.05
export const SPARKLINE_STEP = 0.05

export const HEATMAP_CHANGED = '#ff3b6b'
export const HEATMAP_STEADY = '#0b0b0f'

export const BRAND_MARK = '▦'
export const ROOT_ELEMENT_ID = 'root'
export const STAGE_ELEMENT_ID = 'comparison'
export const MISSING_ROOT_MESSAGE = 'The comparison page root element is missing.'

export const ICON_VIEWBOX = '0 0 16 16'
export const PLAY_ICON_PATH = 'M4 2.5v11l9-5.5z'
export const PAUSE_ICON_PATH = 'M3.5 2.5h3v11h-3zM9.5 2.5h3v11h-3z'

export const HOW_IT_WORKS_GLYPHS: Readonly<Record<string, string>> = {
  regions: '[ ▢ ]',
  palette: '◐',
  steadiness: '1 1 1',
  smoothing: '0 ~ 1',
  contour: '/ | \\',
}

/* Source pages for credited samples; only provenance recorded in THIRD_PARTY_NOTICES.md belongs here. */
export const CREDIT_LINKS: Readonly<Record<string, string>> = {
  candle: 'https://commons.wikimedia.org/wiki/File:Candle_flame_closeup_animation.gif',
  earth: 'https://commons.wikimedia.org/wiki/File:EpicEarth-Globespin(2016May29).gif',
  horse: 'https://commons.wikimedia.org/wiki/File:Muybridge_race_horse_animated.gif',
  kitten: 'https://tenor.com/view/knight-kitten-kitten-with-sword-gif-5345953629544928415',
}

/**
 * Sample order of the published manifest. While the manifest loads, the placeholders size their
 * text from these samples so the layout keeps the loaded page's positions; compare.html repeats it.
 */
export const PLACEHOLDER_SAMPLE_IDS = [
  'candle-flame',
  'earth-spin',
  'kitten-knight',
  'race-horse',
] as const
/**
 * Typical numbers for a technique summary while the manifest loads, so its placeholder bar wraps
 * like the loaded line on narrow screens; compare.html repeats the resulting text.
 */
export const PLACEHOLDER_SUMMARY_VALUES = Object.freeze({
  factor: '20',
  percent: '90',
  size: '113',
  share: '0.5',
})
