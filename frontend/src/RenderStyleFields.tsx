import { useId } from 'react'
import { studioCopy } from './locales/studioCopy'
import { MAX_CONTRAST, MIN_CONTRAST } from './processing/bounds'
import { COLOR_MODE_NAMES } from './processing/protocol'
import type { ColorModeName, ColourRole } from './processing/protocol'
import type { StudioSettings } from './processing/types'
import { StyleColourField } from './StyleColourField'
import { Checkbox, SegmentedChoice, SliderField } from './ui'

export { colourProblem } from './colourDraft'

export interface RenderStyleFieldsProps {
  readonly settings: StudioSettings
  /** The foreground text as typed; it is applied only while it is a valid `#RRGGBB` colour. */
  readonly foregroundDraft: string
  /** The background text as typed; it is applied only while it is a valid `#RRGGBB` colour. */
  readonly backgroundDraft: string
  readonly onColourChange: (role: ColourRole, value: string) => void
  readonly onColourDraftChange: (role: ColourRole, draft: string) => void
  readonly onColorModeChange: (mode: ColorModeName) => void
  readonly onContrastChange: (value: number) => void
  readonly onInvertChange: (value: boolean) => void
}

const COLOR_MODE_OPTIONS = COLOR_MODE_NAMES.map((value) => ({
  value,
  label: studioCopy.colour.modes[value],
}))

/**
 * Colour mode first, then the colours it uses, contrast and invert. Monochrome draws glyphs in the
 * foreground colour; source colour ignores it, so its field is unmounted while the caller keeps the
 * draft. The background applies in both modes. One format note describes every hex field.
 */
export function RenderStyleFields({
  settings,
  foregroundDraft,
  backgroundDraft,
  onColourChange,
  onColourDraftChange,
  onColorModeChange,
  onContrastChange,
  onInvertChange,
}: RenderStyleFieldsProps) {
  const contrastId = useId()
  const formatId = useId()
  const monochrome = settings.colorMode === 'monochrome'
  return (
    <div className="style-fields">
      <SegmentedChoice
        legend={studioCopy.colour.modeLegend}
        columns={2}
        options={COLOR_MODE_OPTIONS}
        value={settings.colorMode}
        onChange={onColorModeChange}
      />
      {monochrome && (
        <StyleColourField
          role="foreground"
          accepted={settings.foreground}
          draft={foregroundDraft}
          describedBy={formatId}
          onColourChange={onColourChange}
          onColourDraftChange={onColourDraftChange}
        />
      )}
      <StyleColourField
        role="background"
        accepted={settings.background}
        draft={backgroundDraft}
        note={monochrome ? null : studioCopy.colour.sourceBackground}
        describedBy={formatId}
        onColourChange={onColourChange}
        onColourDraftChange={onColourDraftChange}
      />
      <p className="field-note" id={formatId}>
        {studioCopy.colour.format}
      </p>
      <SliderField
        id={contrastId}
        name="contrast"
        label="Contrast"
        min={MIN_CONTRAST}
        max={MAX_CONTRAST}
        step={1}
        value={settings.contrast}
        onChange={onContrastChange}
      />
      <Checkbox
        name="invert"
        label="Invert tones"
        checked={settings.invert}
        onChange={onInvertChange}
      />
    </div>
  )
}
