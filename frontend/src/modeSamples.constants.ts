import type { RenderModeName } from './processing/protocol'

/**
 * Illustrative samples for the render-mode picker tiles. Each entry is the engine's own UTF-8 text
 * output (`Renderer::text_rows`, every row 20 characters wide, trailing spaces kept) for one
 * synthetic 240-pixel-wide motif: a softly shaded sphere on a near-black ground, lit from the upper
 * left with a highlight there and a dark limb at the lower right.
 *
 * Settings: cell size 12, font size 16, threshold 128, contrast 0, no invert, monochrome, the
 * default ramp ` .:-=+*#%@` for ASCII. Binary uses classic sampling on a 240x96 render of the motif
 * (20x8 cells); ASCII, Block and Contour use average sampling on a 240x192 render with the cell
 * height derived from the font aspect (26 source pixels, 20x8 cells).
 *
 * Regenerate these rows from the engine whenever a glyph set, block level or ramp changes.
 */
export const MODE_SAMPLES: Readonly<Record<RenderModeName, readonly string[]>> = Object.freeze({
  binary: [
    '11111110000001111111',
    '11110000000000001111',
    '11100000000000000111',
    '11000000000000000111',
    '11100000000000001111',
    '11100000000000011111',
    '11110000000001111111',
    '11111111111111111111',
  ],
  ascii: [
    '     .-+***+=-.     ',
    '   .*@@@@%%%##*=.   ',
    '  .%@@@@%%%###**+.  ',
    '  =%%%%%%####**++:  ',
    '  :########***++=.  ',
    '   -*******+++==:   ',
    '    .-=++++==-:.    ',
    '        .::.        ',
  ],
  block: [
    '      ▒▒▓▓▓▒▒░      ',
    '   ░▓██████▓▓▓▓▒    ',
    '  ░▓██████▓▓▓▓▓▓▒   ',
    '  ▒▓███▓▓▓▓▓▓▓▓▒▒░  ',
    '  ░▓▓▓▓▓▓▓▓▓▓▓▒▒▒░  ',
    '   ░▓▓▓▓▓▓▓▒▒▒▒▒░   ',
    '     ░▒▒▒▒▒▒▒░░     ',
    '        ░░░         ',
  ],
  contour: [
    '   /////---\\\\\\\\\\    ',
    '  ///------\\--\\\\\\\\  ',
    '  ///@@@%%%###*\\\\\\  ',
    ' |||%%%%%####**+||  ',
    ' \\\\\\-######**/////  ',
    '  \\\\-----------///  ',
    '   \\-----------//   ',
    '     ---------      ',
  ],
})
