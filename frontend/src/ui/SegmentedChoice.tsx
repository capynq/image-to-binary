import { useId } from 'react'
import type { ReactNode } from 'react'

export interface SegmentedOption<T extends string> {
  readonly value: T
  readonly label: string
  /** Linked to the option's radio with `aria-describedby`; visible help belongs to the caller. */
  readonly description?: string | undefined
  readonly disabled?: boolean
  /** Decorative picture drawn inside the option; hidden from assistive technology, which reads `label`. */
  readonly visual?: ReactNode
  /** Tooltip on the option, for options whose label is hidden visually. */
  readonly title?: string | undefined
}

export interface SegmentedChoiceProps<T extends string> {
  /**
   * The group's accessible name. It is hidden visually: every studio group sits under a visible
   * heading or names itself through its options.
   */
  readonly legend: string
  /** Hides every option label visually; each radio keeps its label as its accessible name. */
  readonly labelsHidden?: boolean
  readonly options: readonly SegmentedOption<T>[]
  readonly value: T
  readonly onChange: (value: T) => void
  readonly columns?: 2 | 3
  readonly className?: string
  /** Extra class on the options wrapper, kept for stylesheet and harness hooks. */
  readonly optionsClassName?: string
}

/**
 * A native radio group inside a fieldset. The selected option carries two non-colour cues: a
 * check mark drawn from `data-state="selected"` and a heavier border, so the choice is never
 * conveyed by colour alone. Arrow keys move the choice because the inputs are native radios. An
 * option's `visual` is decoration only: the radio's accessible name is always its `label`.
 */
export function SegmentedChoice<T extends string>({
  legend,
  labelsHidden = false,
  options,
  value,
  onChange,
  columns = 3,
  className,
  optionsClassName,
}: SegmentedChoiceProps<T>) {
  const groupName = useId()
  return (
    <fieldset className={`mode-fieldset segmented-choice ${className ?? ''}`.trim()}>
      <legend className="visually-hidden">{legend}</legend>
      <div className={`mode-options segmented-columns-${columns} ${optionsClassName ?? ''}`.trim()}>
        {options.map((option, index) => {
          const selected = option.value === value
          return (
            <label
              key={option.value}
              title={option.title}
              className={`mode-option ${selected ? 'is-selected' : ''} ${option.disabled === true ? 'is-disabled' : ''}`.trim()}
            >
              <input
                type="radio"
                name={groupName}
                value={option.value}
                checked={selected}
                disabled={option.disabled ?? false}
                aria-describedby={
                  option.description === undefined ? undefined : `${groupName}-${index}`
                }
                onChange={() => onChange(option.value)}
              />
              {option.visual !== undefined && (
                <span className="choice-visual" aria-hidden="true">
                  {option.visual}
                </span>
              )}
              <span className={labelsHidden ? 'visually-hidden' : 'choice-label'}>
                {option.label}
              </span>
              <span
                className="choice-cue"
                aria-hidden="true"
                data-state={selected ? 'selected' : 'unselected'}
              >
                {selected && (
                  <svg className="choice-check" viewBox="0 0 12 12" focusable="false">
                    <path
                      d="M2.2 6.4 4.8 9l5-6"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                )}
              </span>
            </label>
          )
        })}
      </div>
      {options.map((option, index) =>
        option.description === undefined ? null : (
          <span key={option.value} className="visually-hidden" id={`${groupName}-${index}`}>
            {option.description}
          </span>
        ),
      )}
    </fieldset>
  )
}
