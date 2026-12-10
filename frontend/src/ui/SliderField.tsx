import type { CSSProperties, ReactNode } from 'react'

export interface SliderFieldProps {
  readonly id: string
  readonly name: string
  /** Stable accessible name; it never includes the current value. */
  readonly label: string
  readonly min: number
  readonly max: number
  readonly step?: number
  readonly value: number
  /** Appended to the value in the visible output and in `aria-valuetext`, for example `px`. */
  readonly unit?: string
  readonly disabled?: boolean
  readonly describedBy?: string | undefined
  /**
   * Decorative paint drawn on the track under a narrow thumb, hidden from assistive technology.
   * It inherits `--slider-ratio`, the value's place along the thumb's travel from 0 to 1.
   */
  readonly paint?: ReactNode
  /** Decorative captions drawn under the track, such as `SliderEnds`; they must be `aria-hidden`. */
  readonly ends?: ReactNode
  readonly onChange: (value: number) => void
}

function travelRatio(value: number, min: number, max: number): number {
  return max > min ? Math.min(1, Math.max(0, (value - min) / (max - min))) : 0
}

/**
 * A range input whose label and value output sit side by side, never nested: the label names the
 * control and the `output` shows its value, linked with `htmlFor`. `aria-valuetext` repeats the
 * value with its unit so assistive technology does not read a bare number. With a `paint`, the
 * native input keeps every attribute and draws only its thumb over the paint; `ends` follow it.
 */
export function SliderField({
  id,
  name,
  label,
  min,
  max,
  step,
  value,
  unit = '',
  disabled = false,
  describedBy,
  paint,
  ends,
  onChange,
}: SliderFieldProps) {
  const shown = `${value}${unit}`
  const input = (
    <input
      id={id}
      name={name}
      autoComplete="off"
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      disabled={disabled}
      aria-valuetext={shown}
      aria-describedby={describedBy}
      onChange={(event) => onChange(Number(event.target.value))}
    />
  )
  return (
    <>
      <div className="range-heading">
        <label className="field-label" htmlFor={id}>
          {label}
        </label>
        <output htmlFor={id}>{shown}</output>
      </div>
      {paint === undefined ? (
        input
      ) : (
        <div
          className="slider-track"
          style={{ '--slider-ratio': travelRatio(value, min, max) } as CSSProperties}
        >
          {input}
          <span className="slider-paint" aria-hidden="true">
            {paint}
          </span>
        </div>
      )}
      {ends}
    </>
  )
}
