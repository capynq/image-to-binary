import { useEffect, useRef } from 'react'
import { decodeFirstFrame } from './gifTrack'
import type { CompareSample } from './manifest'
import { sourceAssetUrl } from './manifest'
import type { GifSupport } from './useGifSupport'

interface SampleThumbnailProps {
  readonly sample: CompareSample
  readonly support: GifSupport
}

/** A still first frame when frames can be decoded, otherwise the GIF itself. Decorative. */
export default function SampleThumbnail({ sample, support }: SampleThumbnailProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const url = sourceAssetUrl(sample)

  useEffect(() => {
    const canvas = canvasRef.current
    const context = canvas?.getContext('2d') ?? null
    if (support !== 'canvas' || canvas === null || context === null) return undefined
    const controller = new AbortController()
    decodeFirstFrame(url, controller.signal).then(
      (bitmap) => {
        if (!controller.signal.aborted) {
          canvas.width = bitmap.width
          canvas.height = bitmap.height
          context.drawImage(bitmap, 0, 0)
        }
        bitmap.close()
      },
      () => undefined,
    )
    return () => controller.abort()
  }, [url, support])

  if (support === 'image') {
    return (
      <img
        className="cmp-thumb"
        src={url}
        alt=""
        width={sample.width}
        height={sample.height}
        decoding="async"
      />
    )
  }
  return (
    <canvas
      ref={canvasRef}
      className="cmp-thumb"
      width={sample.width}
      height={sample.height}
      aria-hidden="true"
    />
  )
}
