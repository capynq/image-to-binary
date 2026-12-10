/**
 * For each font size, the smallest Classic binary cell size whose tile visibly crops neither
 * classic glyph, `0` nor `1`; `null` would mean that even the largest cell crops one of them. A
 * glyph counts as cropped once the tile drops at least 10% of its inked pixels (alpha above 0), so
 * a lost antialiased edge row alone is not marked.
 *
 * Classic binary draws each glyph centred in a cell-by-cell tile and clips it there, so a font
 * size crops in every cell smaller than its entry. The values were generated from the engine's
 * bundled IBM Plex Mono, rasterized by fontdue and placed by the renderer's integer tile math.
 * Regenerate them if the font, its rasterization, the glyph placement or the 10% share
 * (`VISIBLE_CROP_PERCENT`) changes: the Rust tests in
 * `crates/processing/src/renderer/crop_table_tests.rs` recompute them with the engine, and
 * `cargo test -p image-to-binary-processing crop_table` fails while they differ, printing the
 * engine's `(fontSize, Some(cellSize))` pairs to copy here. Keep one `fontSize: cellSize` entry
 * per font size.
 */
export const CLASSIC_FIT_CELL_SIZE: Readonly<Record<number, number | null>> = Object.freeze({
  8: 7,
  9: 7,
  10: 8,
  11: 9,
  12: 9,
  13: 9,
  14: 10,
  15: 11,
  16: 11,
  17: 12,
  18: 12,
  19: 13,
  20: 14,
  21: 14,
  22: 15,
  23: 16,
  24: 16,
  25: 17,
  26: 18,
  27: 18,
  28: 19,
  29: 20,
  30: 20,
})
