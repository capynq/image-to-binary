import { useId } from 'react'
import { ColourModeSwatch } from './ColourModeSwatch'
import { studioCopy } from './locales/studioCopy'
import { MAX_CONTRAST, MIN_CONTRAST } from './processing/bounds'
import { COLOR_MODE_NAMES } from './processing/protocol'
import type { ColorModeName, ColourRole } from './processing/protocol'
import type { StudioSettings } from './processing/types'
import { StyleColourField } from './StyleColourField'
import { Checkbox, SegmentedChoice, SliderEnds, SliderField } from './ui'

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

/**
 * Colour mode as two native radio tiles that preview it in the accepted colours, then the colours
 * it uses, contrast and invert. Monochrome draws glyphs in the foreground colour; source colour
 * ignores it, so its row is unmounted while the caller keeps the draft. The background applies in
 * both modes.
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
  const copy = studioCopy.colour
  const contrastId = useId()
  const monochrome = settings.colorMode === 'monochrome'
  return (
    <div className="style-fields">
      <SegmentedChoice
        legend={copy.modeLegend}
        columns={2}
        className="colour-tile-choice"
        optionsClassName="colour-tiles"
        options={COLOR_MODE_NAMES.map((value) => ({
          value,
          label: copy.modes[value],
          visual: (
            <ColourModeSwatch
              mode={value}
              foreground={settings.foreground}
              background={settings.background}
            />
          ),
        }))}
        value={settings.colorMode}
        onChange={onColorModeChange}
      />
      <div className="colour-rows">
        {monochrome && (
          <StyleColourField
            role="foreground"
            accepted={settings.foreground}
            draft={foregroundDraft}
            onColourChange={onColourChange}
            onColourDraftChange={onColourDraftChange}
          />
        )}
        <StyleColourField
          role="background"
          accepted={settings.background}
          draft={backgroundDraft}
          onColourChange={onColourChange}
          onColourDraftChange={onColourDraftChange}
        />
      </div>
      <SliderField
        id={contrastId}
        name="contrast"
        label={copy.contrast}
        min={MIN_CONTRAST}
        max={MAX_CONTRAST}
        step={1}
        value={settings.contrast}
        paint={<span className="contrast-paint" />}
        ends={
          <SliderEnds
            start={copy.contrastEnds.start}
            middle={copy.contrastEnds.middle}
            end={copy.contrastEnds.end}
          />
        }
        onChange={onContrastChange}
      />
      <Checkbox
        name="invert"
        label={copy.invert}
        checked={settings.invert}
        onChange={onInvertChange}
      />
    </div>
  )
}
