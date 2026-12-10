import { MODE_SAMPLES } from './modeSamples.constants'
import type { RenderModeName } from './processing/protocol'

export interface ModeSampleProps {
  readonly mode: RenderModeName
}

/**
 * The engine's own text output for one render mode, drawn row by row in the monospace face with
 * every space kept. It is decoration inside a labelled choice, so it carries no name of its own.
 */
export function ModeSample({ mode }: ModeSampleProps) {
  return (
    <span className="mode-sample">
      {MODE_SAMPLES[mode].map((row, index) => (
        <span key={index} className="mode-sample-row">
          {row}
        </span>
      ))}
    </span>
  )
}
