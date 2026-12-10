import { copy } from './copy'
import GifView from './GifView'
import type { CompareSample } from './manifest'
import { sourceAssetUrl } from './manifest'
import type { PlaybackClock } from './playbackClock'
import { fillTemplate } from './template'
import type { GifSupport } from './useGifSupport'

interface SourceViewProps {
  readonly sample: CompareSample
  readonly sampleName: string
  readonly support: GifSupport
  readonly clock: PlaybackClock
}

export default function SourceView({ sample, sampleName, support, clock }: SourceViewProps) {
  return (
    <figure className="cmp-source">
      <figcaption className="cmp-source-caption">{copy.stage.original}</figcaption>
      <GifView
        url={sourceAssetUrl(sample)}
        width={sample.width}
        height={sample.height}
        label={fillTemplate(copy.stage.originalLabel, { sample: sampleName })}
        support={support}
        clock={clock}
      />
    </figure>
  )
}
