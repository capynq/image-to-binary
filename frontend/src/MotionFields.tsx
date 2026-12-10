import { useId } from 'react'
import { MAX_SMOOTHING, MAX_STEADINESS, MIN_SMOOTHING, MIN_STEADINESS } from './processing/bounds'
import { studioCopy } from './locales/studioCopy'
import { SMOOTHING_STEP, STEADINESS_STEP } from './MotionFields.constants'
import { SliderField } from './ui'

export type MotionSetting = 'steadiness' | 'smoothing'

export interface MotionFieldsProps {
  readonly steadiness: number
  readonly smoothing: number
  readonly onChange: (key: MotionSetting, value: number) => void
}

/**
 * The temporal filter of an animation: a native fieldset named by its legend, holding the
 * steadiness and smoothing sliders, each described by the visible hint beneath it.
 */
export function MotionFields({ steadiness, smoothing, onChange }: MotionFieldsProps) {
  const copy = studioCopy.motion
  const steadinessId = useId()
  const steadinessHintId = useId()
  const smoothingId = useId()
  const smoothingHintId = useId()
  return (
    <fieldset className="motion-fields">
      <legend className="motion-legend">{copy.legend}</legend>
      <SliderField
        id={steadinessId}
        name="steadiness"
        label={copy.steadiness.label}
        min={MIN_STEADINESS}
        max={MAX_STEADINESS}
        step={STEADINESS_STEP}
        value={steadiness}
        describedBy={steadinessHintId}
        onChange={(value) => onChange('steadiness', value)}
      />
      <p className="field-note" id={steadinessHintId}>
        {copy.steadiness.hint}
      </p>
      <SliderField
        id={smoothingId}
        name="smoothing"
        label={copy.smoothing.label}
        unit={copy.smoothing.unit}
        min={MIN_SMOOTHING}
        max={MAX_SMOOTHING}
        step={SMOOTHING_STEP}
        value={smoothing}
        describedBy={smoothingHintId}
        onChange={(value) => onChange('smoothing', value)}
      />
      <p className="field-note" id={smoothingHintId}>
        {copy.smoothing.hint}
      </p>
    </fieldset>
  )
}
