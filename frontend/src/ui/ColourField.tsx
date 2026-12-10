import { useId } from 'react'
import { TextField } from './TextField'

export interface ColourFieldProps {
  readonly label: string
  readonly pickerName: string
  readonly hexName: string
  /** The colour the render uses; the picker always shows it. */
  readonly accepted: string
  /** The hex text as typed. */
  readonly draft: string
  /** Problem text for the draft, or `null` when it is a valid colour. */
  readonly error: string | null
  readonly onPick: (value: string) => void
  readonly onDraftChange: (draft: string) => void
  /** Called when the picker opens; the caller resets the draft to the accepted colour. */
  readonly onPickerOpen?: () => void
  /** A visible note under this field, or `null`; it describes the hex field first. */
  readonly note?: string | null
  /** Ids of notes outside the field, such as one format hint shared by several colour fields. */
  readonly describedBy?: string | undefined
}

/**
 * A native colour picker beside a hex text field. The picker is always valid and applies at once;
 * the hex field reports the caller's problem text through `TextField` and is described by `note`
 * and then by the `describedBy` ids.
 */
export function ColourField({
  label,
  pickerName,
  hexName,
  accepted,
  draft,
  error,
  onPick,
  onDraftChange,
  onPickerOpen,
  note = null,
  describedBy,
}: ColourFieldProps) {
  const pickerId = useId()
  const hexId = useId()
  const noteId = useId()
  const described = [note === null ? undefined : noteId, describedBy]
    .filter((part): part is string => part !== undefined && part !== '')
    .join(' ')

  return (
    <div className="colour-field">
      <div className="colour-controls">
        <div className="colour-picker">
          <label className="field-label" htmlFor={pickerId}>
            {label}
          </label>
          <input
            id={pickerId}
            className="colour-input"
            type="color"
            name={pickerName}
            value={accepted}
            onClick={onPickerOpen}
            onChange={(event) => onPick(event.target.value)}
          />
        </div>
        <div className="colour-hex">
          <TextField
            id={hexId}
            name={hexName}
            label={`${label} hex`}
            value={draft}
            onChange={onDraftChange}
            error={error}
            describedBy={described === '' ? undefined : described}
          />
        </div>
      </div>
      {note !== null && (
        <p className="field-note" id={noteId}>
          {note}
        </p>
      )}
    </div>
  )
}
