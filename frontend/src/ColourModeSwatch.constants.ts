import { MODE_SAMPLES } from './modeSamples.constants'

/** Glyph rows of the colour-mode swatches: a slice of the engine's ASCII sample. */
export const SWATCH_ROWS: readonly string[] = Object.freeze(
  MODE_SAMPLES.ascii.slice(1, 4).map((row) => row.slice(3, 17)),
)

/** Column colours that stand in for an image's own colours in the source-colour swatch. */
export const SWATCH_SOURCE_COLOURS: readonly string[] = Object.freeze([
  '#ef6f5e',
  '#f59f45',
  '#f2cf4a',
  '#8fcf5a',
  '#45b7c4',
  '#5c8cf0',
  '#a77cf2',
])
