import { useId } from 'react'
import type { TechniqueId } from './compare.constants'
import { copy } from './copy'

export interface TechniqueOption {
  readonly id: TechniqueId
  readonly name: string
  /** Place in the progression, e.g. "Step 2"; empty for none. */
  readonly step: string
  readonly summary: string | null
}

interface TechniqueSwitcherProps {
  readonly options: ReadonlyArray<TechniqueOption>
  readonly value: TechniqueId | null
  readonly onChange: (id: TechniqueId) => void
}

export default function TechniqueSwitcher({ options, value, onChange }: TechniqueSwitcherProps) {
  const groupName = useId()
  if (options.length === 0) return <p className="cmp-note">{copy.stage.noTechnique}</p>
  return (
    <fieldset className="cmp-techniques">
      <legend className="cmp-techniques-legend">{copy.stage.techniqueLegend}</legend>
      <div className="cmp-technique-options">
        {options.map((option) => (
          <label key={option.id} className="cmp-technique">
            <input
              className="cmp-technique-input"
              type="radio"
              name={groupName}
              value={option.id}
              checked={option.id === value}
              onChange={() => onChange(option.id)}
            />
            {option.step === '' ? null : <span className="cmp-technique-step">{option.step}</span>}
            <span className="cmp-technique-name">{option.name}</span>
            {option.summary === null ? null : (
              <span className="cmp-technique-summary">{option.summary}</span>
            )}
          </label>
        ))}
      </div>
    </fieldset>
  )
}
