import { useId } from 'react'
import ArtworkView from './ArtworkView'
import ChangeMetrics from './ChangeMetrics'
import {
  BASELINE_VARIANT,
  DEFAULT_TECHNIQUE,
  STAGE_ELEMENT_ID,
  TECHNIQUE_TRAITS,
} from './compare.constants'
import type { TechniqueId } from './compare.constants'
import { copy, sampleText, variantText } from './copy'
import FlickerToggle from './FlickerToggle'
import { findVariant } from './manifest'
import type { CompareSample } from './manifest'
import { namedVariant, techniqueSummary } from './metricText'
import PlaybackControls from './PlaybackControls'
import SourceView from './SourceView'
import TechniqueSwitcher from './TechniqueSwitcher'
import type { TechniqueOption } from './TechniqueSwitcher'
import { availableTechniques, stepBase } from './techniques'
import type { GifSupport } from './useGifSupport'
import { usePlaybackClock } from './usePlaybackClock'

interface CompareStageProps {
  readonly sample: CompareSample
  readonly technique: TechniqueId | null
  readonly showFlicker: boolean
  readonly support: GifSupport
  readonly onTechnique: (id: TechniqueId) => void
  readonly onFlicker: (checked: boolean) => void
}

/** One sample's views on a shared clock. Mount with `key={sample.id}` so each sample starts at frame 0. */
export default function CompareStage({
  sample,
  technique,
  showFlicker,
  support,
  onTechnique,
  onFlicker,
}: CompareStageProps) {
  const clock = usePlaybackClock()
  const headingId = useId()
  const sampleCopy = sampleText(sample.id)
  const before = findVariant(sample, BASELINE_VARIANT)
  const after = findVariant(sample, technique)
  const likeForLike = technique === null || TECHNIQUE_TRAITS[technique].likeForLike
  const options: TechniqueOption[] = availableTechniques(sample).flatMap((id) => {
    const variant = findVariant(sample, id)
    if (variant === undefined) return []
    const text = variantText(id, variant.label)
    const summary = techniqueSummary(before, variant, TECHNIQUE_TRAITS[id].likeForLike)
    return [{ id, name: text.name, step: text.step, summary }]
  })

  return (
    <section className="cmp-stage" id={STAGE_ELEMENT_ID} aria-labelledby={headingId} tabIndex={-1}>
      <div className="cmp-stage-head">
        <div className="cmp-stage-title">
          <h2 id={headingId}>{sampleCopy.name}</h2>
          {sampleCopy.note === '' ? null : <p className="cmp-stage-note">{sampleCopy.note}</p>}
        </div>
        <TechniqueSwitcher options={options} value={technique} onChange={onTechnique} />
      </div>
      <div className="cmp-views">
        <ArtworkView
          sampleId={sample.id}
          sampleName={sampleCopy.name}
          variant={before}
          variantId={BASELINE_VARIANT}
          tone="before"
          emptyMessage={copy.stage.missing}
          showFlicker={showFlicker}
          support={support}
          clock={clock}
        />
        <ArtworkView
          sampleId={sample.id}
          sampleName={sampleCopy.name}
          variant={after}
          variantId={technique ?? DEFAULT_TECHNIQUE}
          tone="after"
          emptyMessage={copy.stage.missing}
          showFlicker={showFlicker}
          support={support}
          clock={clock}
        />
      </div>
      <div className="cmp-deck">
        {support === 'image' ? (
          <p className="cmp-note cmp-unsupported">{copy.playback.unsupported}</p>
        ) : (
          <PlaybackControls clock={clock} />
        )}
        <FlickerToggle checked={showFlicker} onChange={onFlicker} />
        <SourceView sample={sample} sampleName={sampleCopy.name} support={support} clock={clock} />
      </div>
      <ChangeMetrics
        before={namedVariant(before)}
        after={namedVariant(after)}
        likeForLike={likeForLike}
        step={namedVariant(stepBase(sample, technique))}
        clock={clock}
      />
    </section>
  )
}
