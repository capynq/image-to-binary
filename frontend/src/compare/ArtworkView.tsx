import { copy, variantText } from './copy'
import GifView from './GifView'
import type { CompareVariant } from './manifest'
import { variantAssetUrl } from './manifest'
import type { PlaybackClock } from './playbackClock'
import { fillTemplate } from './template'
import type { GifSupport } from './useGifSupport'

interface ArtworkViewProps {
  readonly sampleId: string
  readonly sampleName: string
  readonly variant: CompareVariant | undefined
  /** Copy id used for the caption when the variant is missing. */
  readonly variantId: string
  readonly tone: 'before' | 'after'
  readonly emptyMessage: string
  readonly showFlicker: boolean
  readonly support: GifSupport
  readonly clock: PlaybackClock
}

export default function ArtworkView({
  sampleId,
  sampleName,
  variant,
  variantId,
  tone,
  emptyMessage,
  showFlicker,
  support,
  clock,
}: ArtworkViewProps) {
  const text = variantText(variant?.id ?? variantId, variant?.label ?? variantId)
  const label = fillTemplate(showFlicker ? copy.stage.heatmapLabel : copy.stage.artworkLabel, {
    name: text.name,
    sample: sampleName,
  })
  return (
    <figure className={`cmp-view cmp-view-${tone}`}>
      <figcaption className="cmp-view-caption">
        <span className="cmp-view-name">
          <span className={`cmp-key cmp-key-${tone}`} aria-hidden="true" />
          {text.name}
        </span>
        {text.description === '' ? null : (
          <span className="cmp-view-description">{text.description}</span>
        )}
      </figcaption>
      {variant === undefined ? (
        <div className="cmp-media-frame cmp-media-empty">
          <p className="cmp-media-status">{emptyMessage}</p>
        </div>
      ) : (
        <GifView
          url={variantAssetUrl(sampleId, showFlicker ? variant.heatmap : variant.file)}
          width={variant.width}
          height={variant.height}
          label={label}
          support={support}
          clock={clock}
        />
      )}
    </figure>
  )
}
