import { MAX_CELL_SIZE, MAX_FONT_SIZE, MIN_CELL_SIZE, MIN_FONT_SIZE } from './processing/bounds'
import { samplingForMode } from './processing/protocol'
import type { ColorModeName, ColourRole, RenderModeName } from './processing/protocol'
import type { StudioSettings } from './processing/types'
import { CellSizePaint } from './CellSizePaint'
import { FontSizePaint } from './FontSizePaint'
import { classicCropStart, cropZoneFrom } from './glyphCrop'
import { studioCopy } from './locales/studioCopy'
import { MotionFields } from './MotionFields'
import type { MotionSetting } from './MotionFields'
import { RenderModeFields } from './RenderModeFields'
import { RenderStyleFields } from './RenderStyleFields'
import { InspectorSection, SliderEnds, SliderField } from './ui'

export type SizeSetting = 'cellSize' | 'fontSize' | 'threshold'

export interface RenderingSectionProps {
  readonly settings: StudioSettings
  readonly rampDraft: string
  readonly foregroundDraft: string
  readonly backgroundDraft: string
  /** True for an animated source; only then is the motion section shown. */
  readonly animated: boolean
  /** The comparison page linked from the motion section, or `null` where there is none. */
  readonly compareHref: string | null
  readonly onSizeChange: (key: SizeSetting, value: number) => void
  readonly onModeChange: (mode: RenderModeName) => void
  readonly onRampDraftChange: (draft: string) => void
  readonly onColourChange: (role: ColourRole, value: string) => void
  readonly onColourDraftChange: (role: ColourRole, draft: string) => void
  readonly onColorModeChange: (mode: ColorModeName) => void
  readonly onContrastChange: (value: number) => void
  readonly onInvertChange: (value: boolean) => void
  readonly onMotionChange: (key: MotionSetting, value: number) => void
}

/**
 * The inspector's rendering settings in groups: style (the mode and the one control it reads),
 * size, colour, and motion for an animation. Every change applies at once; the artwork follows
 * through the automatic render. In classic binary the font size track hatches the sizes whose
 * glyphs the current cell size crops.
 */
export function RenderingSection({
  settings,
  rampDraft,
  foregroundDraft,
  backgroundDraft,
  animated,
  compareHref,
  onSizeChange,
  onModeChange,
  onRampDraftChange,
  onColourChange,
  onColourDraftChange,
  onColorModeChange,
  onContrastChange,
  onInvertChange,
  onMotionChange,
}: RenderingSectionProps) {
  const sections = studioCopy.inspector.sections
  const size = studioCopy.size
  const cropStart =
    samplingForMode(settings.mode) === 'classic' ? classicCropStart(settings.cellSize) : null
  return (
    <>
      <InspectorSection title={sections.style} className="style-section">
        <RenderModeFields
          mode={settings.mode}
          rampDraft={rampDraft}
          threshold={settings.threshold}
          invert={settings.invert}
          onModeChange={onModeChange}
          onRampDraftChange={onRampDraftChange}
          onThresholdChange={(value) => onSizeChange('threshold', value)}
        />
      </InspectorSection>
      <InspectorSection title={sections.size} className="size-section">
        <SliderField
          id="cell-size"
          name="cellSize"
          label={size.cellSize}
          unit={size.unit}
          min={MIN_CELL_SIZE}
          max={MAX_CELL_SIZE}
          value={settings.cellSize}
          paint={<CellSizePaint />}
          ends={<SliderEnds start={size.cellSizeEnds.start} end={size.cellSizeEnds.end} />}
          onChange={(value) => onSizeChange('cellSize', value)}
        />
        <SliderField
          id="font-size"
          name="fontSize"
          label={size.fontSize}
          unit={size.unit}
          min={MIN_FONT_SIZE}
          max={MAX_FONT_SIZE}
          value={settings.fontSize}
          paint={<FontSizePaint cropStart={cropStart} />}
          ends={
            <SliderEnds
              start={size.fontSizeEnds.start}
              end={size.fontSizeEnds.end}
              zone={
                cropStart === null ? null : { label: size.cropped, from: cropZoneFrom(cropStart) }
              }
            />
          }
          onChange={(value) => onSizeChange('fontSize', value)}
        />
      </InspectorSection>
      <InspectorSection title={sections.colour} className="colour-section">
        <RenderStyleFields
          settings={settings}
          foregroundDraft={foregroundDraft}
          backgroundDraft={backgroundDraft}
          onColourChange={onColourChange}
          onColourDraftChange={onColourDraftChange}
          onColorModeChange={onColorModeChange}
          onContrastChange={onContrastChange}
          onInvertChange={onInvertChange}
        />
      </InspectorSection>
      {animated && (
        <MotionFields
          steadiness={settings.steadiness}
          smoothing={settings.smoothing}
          compareHref={compareHref}
          onChange={onMotionChange}
        />
      )}
    </>
  )
}
