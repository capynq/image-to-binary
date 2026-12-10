/** The binary glyphs marked either side of the Threshold cut: `1` below it, `0` from it on. */
export const THRESHOLD_MARKS = { one: '1', zero: '0' } as const

/** Direction of the Threshold tone axis, dark to light unless the tones are inverted. */
export const THRESHOLD_TONES = { plain: 'dark-to-light', inverted: 'light-to-dark' } as const

/** Checker square sizes in px of the Cell size paint, one per step from finest to coarsest. */
export const CELL_PAINT_SQUARES = [3, 4, 6, 8, 10, 13, 16] as const

/**
 * The Font size paint: how many glyphs it draws, their smallest and largest size in px, and the
 * glyphs it alternates between.
 */
export const FONT_PAINT_GLYPH_COUNT = 26
export const FONT_PAINT_SMALLEST = 5
export const FONT_PAINT_LARGEST = 16
export const FONT_PAINT_GLYPHS = ['1', '0'] as const

/** Grain of the Steadiness paint's noise: SVG `feTurbulence` frequency, octaves and seed. */
export const STEADINESS_NOISE = { frequency: '0.55 0.8', octaves: 2, seed: 7 } as const

/** Colour matrix that turns the noise's red channel into an opaque grey around the calm tone. */
export const STEADINESS_NOISE_TONE = '1.7 0 0 0 -0.47 1.7 0 0 0 -0.47 1.7 0 0 0 -0.47 0 0 0 0 1'

/** Mask colour of the Steadiness noise; white keeps it, so each fade stop's opacity sets it. */
export const STEADINESS_MASK_COLOUR = '#fff'

/** Noise strength along the Steadiness track as `[offset, opacity]`, calming towards the end. */
export const STEADINESS_FADE: ReadonlyArray<readonly [number, number]> = [
  [0, 1],
  [0.2, 0.7],
  [0.4, 0.44],
  [0.6, 0.23],
  [0.8, 0.08],
  [1, 0],
]
