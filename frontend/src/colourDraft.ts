import { validateColour } from './processing/protocol'
import type { ColourRole } from './processing/protocol'

/** The colour problem that blocks preview and export, or `null`. */
export function colourProblem(draft: string, role: ColourRole): string | null {
  return validateColour(draft, role)
}
