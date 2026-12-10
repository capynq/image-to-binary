import { colourProblem } from './colourDraft'
import { studioCopy } from './locales/studioCopy'
import type { ColourRole } from './processing/protocol'
import { ColourField } from './ui'

export interface StyleColourFieldProps {
  readonly role: ColourRole
  readonly accepted: string
  readonly draft: string
  /** A visible note under the field, or `null`. */
  readonly note?: string | null
  /** Ids of notes outside the field that describe its hex input. */
  readonly describedBy?: string | undefined
  readonly onColourChange: (role: ColourRole, value: string) => void
  readonly onColourDraftChange: (role: ColourRole, draft: string) => void
}

/** Connects a `ColourField` to the draft rule: only a valid hex reaches the accepted colour. */
export function StyleColourField({
  role,
  accepted,
  draft,
  note = null,
  describedBy,
  onColourChange,
  onColourDraftChange,
}: StyleColourFieldProps) {
  const problem = colourProblem(draft, role)
  return (
    <ColourField
      label={studioCopy.colour[role]}
      pickerName={`${role}Picker`}
      hexName={role}
      accepted={accepted}
      draft={draft}
      error={problem === null ? null : `Not applied: ${problem}.`}
      note={note}
      describedBy={describedBy}
      onPick={(value) => onColourChange(role, value)}
      onDraftChange={(next) => {
        onColourDraftChange(role, next)
        if (colourProblem(next, role) === null) onColourChange(role, next)
      }}
      onPickerOpen={() => onColourDraftChange(role, accepted)}
    />
  )
}
