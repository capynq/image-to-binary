import { useId } from 'react'
import { copy } from './copy'

interface FlickerToggleProps {
  readonly checked: boolean
  readonly onChange: (checked: boolean) => void
}

export default function FlickerToggle({ checked, onChange }: FlickerToggleProps) {
  const hintId = useId()
  return (
    <div className="cmp-flicker">
      <label className="cmp-switch">
        <input
          className="cmp-switch-input"
          type="checkbox"
          role="switch"
          checked={checked}
          aria-describedby={hintId}
          onChange={(event) => onChange(event.currentTarget.checked)}
        />
        <span className="cmp-switch-track" aria-hidden="true" />
        <span className="cmp-switch-label">{copy.flicker.label}</span>
      </label>
      <p id={hintId} className="cmp-hint">
        <span className="cmp-swatch" aria-hidden="true" />
        {copy.flicker.hint}
      </p>
    </div>
  )
}
