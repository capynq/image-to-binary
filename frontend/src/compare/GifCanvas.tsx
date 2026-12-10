import { useEffect, useRef, useState } from 'react'
import { copy } from './copy'
import { GifTrack } from './gifTrack'
import type { PlaybackClock } from './playbackClock'
import { trackFrame } from './timeline'

interface GifCanvasProps {
  readonly url: string
  readonly width: number
  readonly height: number
  readonly label: string
  readonly clock: PlaybackClock
}

type LoadStatus = 'loading' | 'ready' | 'failed'

/**
 * Draws one GIF on a canvas at the shared clock's frame. While its frames decode it holds the
 * clock, so every view starts together; it offers its timeline in case it is the first ready.
 * Mount it with `key={url}`: the track is owned by one effect run and closed on cleanup.
 */
export default function GifCanvas({ url, width, height, label, clock }: GifCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [status, setStatus] = useState<LoadStatus>('loading')

  useEffect(() => {
    const canvas = canvasRef.current
    const context = canvas?.getContext('2d') ?? null
    if (canvas === null || context === null) return undefined
    const controller = new AbortController()
    const hold = {}
    let track: GifTrack | null = null
    let unsubscribe: (() => void) | null = null
    clock.hold(hold)
    GifTrack.open(url, controller.signal).then(
      (opened) => {
        if (controller.signal.aborted) {
          opened.close()
          return
        }
        track = opened
        canvas.width = opened.width
        canvas.height = opened.height
        clock.offerTimeline(opened.durationsMs)
        const paint = () =>
          opened.show(
            trackFrame(clock.getFrame(), clock.getFrameCount(), opened.frameCount),
            context,
          )
        unsubscribe = clock.subscribe(paint)
        paint()
        setStatus('ready')
        clock.release(hold)
      },
      () => {
        if (controller.signal.aborted) return
        setStatus('failed')
        clock.release(hold)
      },
    )
    return () => {
      controller.abort()
      unsubscribe?.()
      track?.close()
      clock.release(hold)
    }
  }, [url, clock])

  return (
    <div className="cmp-media-frame" aria-busy={status === 'loading'}>
      <canvas
        ref={canvasRef}
        className="cmp-media"
        width={width}
        height={height}
        role="img"
        aria-label={label}
      />
      {status === 'ready' ? null : (
        <p className="cmp-media-status">
          {status === 'failed' ? copy.stage.failed : copy.stage.loading}
        </p>
      )}
    </div>
  )
}
