import GifCanvas from './GifCanvas'
import type { PlaybackClock } from './playbackClock'
import type { GifSupport } from './useGifSupport'

interface GifViewProps {
  readonly url: string
  readonly width: number
  readonly height: number
  readonly label: string
  readonly support: GifSupport
  readonly clock: PlaybackClock
}

/** Synced canvas playback when supported, a plain unsynced image otherwise. */
export default function GifView({ url, width, height, label, support, clock }: GifViewProps) {
  if (support === 'canvas') {
    return (
      <GifCanvas key={url} url={url} width={width} height={height} label={label} clock={clock} />
    )
  }
  if (support === 'image') {
    return (
      <div className="cmp-media-frame">
        <img className="cmp-media" src={url} alt={label} width={width} height={height} />
      </div>
    )
  }
  return (
    <div className="cmp-media-frame" aria-busy="true">
      <canvas className="cmp-media" width={width} height={height} aria-hidden="true" />
    </div>
  )
}
