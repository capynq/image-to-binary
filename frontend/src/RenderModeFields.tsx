import { useId } from 'react'
import { fillTemplate } from './compare/template'
import { studioCopy } from './locales/studioCopy'
import { ModeSample } from './ModeSample'
import { MAX_THRESHOLD, MIN_THRESHOLD } from './processing/bounds'
import { RENDER_MODE_NAMES, validateRamp } from './processing/protocol'
import type { RenderModeName } from './processing/protocol'
import { SegmentedChoice, SliderField, TextField } from './ui'

export interface RenderModeFieldsProps {
  readonly mode: RenderModeName
  /** The ramp text as typed; it is applied only while it is valid. */
  readonly rampDraft: string
  readonly threshold: number
  readonly onModeChange: (mode: RenderModeName) => void
  readonly onRampDraftChange: (draft: string) => void
  readonly onThresholdChange: (value: number) => void
}

/** The ramp problem that blocks preview and export, or `null`. Only ASCII reads the ramp. */
export function rampProblem(mode: RenderModeName, rampDraft: string): string | null {
  return mode === 'ascii' ? validateRamp(rampDraft) : null
}

/**
 * The render mode as four native radio tiles, each showing the engine's own sample of that mode,
 * then the one control the chosen mode reads: the threshold for classic binary, the ramp for
 * ASCII, and nothing for block or contour. The ramp field reports its problem through `TextField`.
 */
export function RenderModeFields({
  mode,
  rampDraft,
  threshold,
  onModeChange,
  onRampDraftChange,
  onThresholdChange,
}: RenderModeFieldsProps) {
  const copy = studioCopy.renderMode
  const rampId = useId()
  const problem = rampProblem(mode, rampDraft)
  return (
    <>
      <SegmentedChoice
        legend={copy.legend}
        columns={2}
        className="mode-tile-choice"
        optionsClassName="mode-tiles"
        options={RENDER_MODE_NAMES.map((value) => ({
          value,
          label: copy.labels[value],
          visual: <ModeSample mode={value} />,
        }))}
        value={mode}
        onChange={onModeChange}
      />
      {mode === 'binary' && (
        <SliderField
          id="threshold"
          name="threshold"
          label={copy.threshold}
          min={MIN_THRESHOLD}
          max={MAX_THRESHOLD}
          value={threshold}
          onChange={onThresholdChange}
        />
      )}
      {mode === 'ascii' && (
        <div className="ramp-field">
          <TextField
            id={rampId}
            name="ramp"
            label={copy.ramp}
            value={rampDraft}
            onChange={onRampDraftChange}
            error={problem === null ? null : fillTemplate(studioCopy.notApplied, { problem })}
          />
        </div>
      )}
    </>
  )
}
