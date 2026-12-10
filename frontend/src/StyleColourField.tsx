import { fillTemplate } from './compare/template'
import { colourProblem } from './colourDraft'
import { studioCopy } from './locales/studioCopy'
import type { ColourRole } from './processing/protocol'
import { ColourField } from './ui'

export interface StyleColourFieldProps {
  readonly role: ColourRole
  readonly accepted: string
  readonly draft: string
  readonly onColourChange: (role: ColourRole, value: string) => void
  readonly onColourDraftChange: (role: ColourRole, draft: string) => void
}

/** Connects a `ColourField` to the draft rule: only a valid hex reaches the accepted colour. */
export function StyleColourField({
  role,
  accepted,
  draft,
  onColourChange,
  onColourDraftChange,
}: StyleColourFieldProps) {
  const copy = studioCopy.colour
  const problem = colourProblem(draft, role)
  return (
    <ColourField
      label={copy[role]}
      hexLabel={fillTemplate(copy.hex, { label: copy[role] })}
      pickerName={`${role}Picker`}
      hexName={role}
      accepted={accepted}
      draft={draft}
      error={problem === null ? null : fillTemplate(studioCopy.notApplied, { problem })}
      placeholder={copy.placeholder}
      onPick={(value) => onColourChange(role, value)}
      onDraftChange={(next) => {
        onColourDraftChange(role, next)
        if (colourProblem(next, role) === null) onColourChange(role, next)
      }}
      onPickerOpen={() => onColourDraftChange(role, accepted)}
    />
  )
}
