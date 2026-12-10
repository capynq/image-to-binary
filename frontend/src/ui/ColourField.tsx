import { useId } from 'react'
import { TextField } from './TextField'

export interface ColourFieldProps {
  /** Visible label of the row; it names the picker. */
  readonly label: string
  /** Accessible name of the hex field, whose label is visually hidden. */
  readonly hexLabel: string
  readonly pickerName: string
  readonly hexName: string
  /** The colour the render uses; the picker always shows it. */
  readonly accepted: string
  /** The hex text as typed. */
  readonly draft: string
  /** Problem text for the draft, or `null` when it is a valid colour. */
  readonly error: string | null
  /** Example of the hex format, shown while the hex field is empty. */
  readonly placeholder?: string | undefined
  readonly onPick: (value: string) => void
  readonly onDraftChange: (draft: string) => void
  /** Called when the picker opens; the caller resets the draft to the accepted colour. */
  readonly onPickerOpen?: () => void
}

/**
 * One compact row: the visible label, a native colour picker and a hex text field. The picker is
 * always valid and applies at once; the hex field reports the caller's problem text through
 * `TextField`, whose error spans the whole row beneath it.
 */
export function ColourField({
  label,
  hexLabel,
  pickerName,
  hexName,
  accepted,
  draft,
  error,
  placeholder,
  onPick,
  onDraftChange,
  onPickerOpen,
}: ColourFieldProps) {
  const pickerId = useId()
  const hexId = useId()

  return (
    <div className="colour-field">
      <label className="colour-label" htmlFor={pickerId}>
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
      <TextField
        id={hexId}
        name={hexName}
        label={hexLabel}
        labelHidden
        placeholder={placeholder}
        value={draft}
        onChange={onDraftChange}
        error={error}
      />
    </div>
  )
}
