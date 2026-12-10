import { SWATCH_ROWS, SWATCH_SOURCE_COLOURS } from './ColourModeSwatch.constants'
import type { ColorModeName } from './processing/protocol'

export interface ColourModeSwatchProps {
  readonly mode: ColorModeName
  /** The accepted foreground colour; monochrome draws every glyph in it. */
  readonly foreground: string
  /** The accepted background colour, which both modes paint behind the glyphs. */
  readonly background: string
}

/**
 * A few glyphs drawn the way a colour mode draws them: all in the foreground colour, or each
 * column in its own colour as the source picture would give it. Decoration inside a labelled
 * choice, so it carries no name of its own.
 */
export function ColourModeSwatch({ mode, foreground, background }: ColourModeSwatchProps) {
  return (
    <span className="colour-swatch" style={{ backgroundColor: background }}>
      {SWATCH_ROWS.map((row, rowIndex) => (
        <span key={rowIndex} className="colour-swatch-row">
          {[...row].map((glyph, column) => (
            <span
              key={column}
              style={{
                color:
                  mode === 'monochrome'
                    ? foreground
                    : SWATCH_SOURCE_COLOURS[column % SWATCH_SOURCE_COLOURS.length],
              }}
            >
              {glyph}
            </span>
          ))}
        </span>
      ))}
    </span>
  )
}
