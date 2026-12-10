import { useId } from 'react'
import { MAX_SMOOTHING, MAX_STEADINESS, MIN_SMOOTHING, MIN_STEADINESS } from './processing/bounds'
import { studioCopy } from './locales/studioCopy'
import { NewTabLink } from './NewTabLink'
import { SMOOTHING_STEP, STEADINESS_STEP } from './MotionFields.constants'
import { InspectorSection, SliderField } from './ui'

export type MotionSetting = 'steadiness' | 'smoothing'

export interface MotionFieldsProps {
  readonly steadiness: number
  readonly smoothing: number
  /** Page that compares these settings on sample clips, linked from the heading row, or `null`. */
  readonly compareHref?: string | null
  readonly onChange: (key: MotionSetting, value: number) => void
}

/**
 * The temporal filter of an animation: an inspector section holding the steadiness and smoothing
 * sliders. When `compareHref` is given, the heading row carries a small new-tab link whose
 * accessible name says where it goes.
 */
export function MotionFields({
  steadiness,
  smoothing,
  compareHref = null,
  onChange,
}: MotionFieldsProps) {
  const copy = studioCopy.motion
  const steadinessId = useId()
  const smoothingId = useId()
  return (
    <InspectorSection
      title={copy.legend}
      className="motion-section"
      aside={
        compareHref === null ? undefined : (
          <NewTabLink className="section-link" href={compareHref}>
            <span className="visually-hidden">{copy.compareLink}</span>
          </NewTabLink>
        )
      }
    >
      <SliderField
        id={steadinessId}
        name="steadiness"
        label={copy.steadiness.label}
        min={MIN_STEADINESS}
        max={MAX_STEADINESS}
        step={STEADINESS_STEP}
        value={steadiness}
        onChange={(value) => onChange('steadiness', value)}
      />
      <SliderField
        id={smoothingId}
        name="smoothing"
        label={copy.smoothing.label}
        unit={copy.smoothing.unit}
        min={MIN_SMOOTHING}
        max={MAX_SMOOTHING}
        step={SMOOTHING_STEP}
        value={smoothing}
        onChange={(value) => onChange('smoothing', value)}
      />
    </InspectorSection>
  )
}
