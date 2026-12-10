import type { CSSProperties } from 'react'
import { PLAYBACK_LABELS, ZOOM_LABELS } from './ComparisonCanvas.constants'
import type { StartupSource } from './startupSource'
import {
  STARTUP_PREVIEW_COPY,
  STARTUP_PREVIEW_FADE_MS,
  STARTUP_PREVIEW_READOUT_FILL,
} from './StartupPreview.constants'
import { Progress } from './ui'

export interface StartupPreviewProps {
  readonly source: StartupSource
  /** Fading out over the ready view; it no longer takes pointer input. */
  readonly leaving: boolean
}

/**
 * Stands in for the comparison canvas while the startup source is imported and rendered. The
 * browser plays the image itself as it streams in, inside a box laid out like the canvas, so the
 * image sits where the split view will draw it. Hidden copies of the control rows keep that box
 * the same size, and the side the artwork will cover carries the rendering cue.
 */
export function StartupPreview({ source, leaving }: StartupPreviewProps) {
  const style = {
    '--startup-aspect': source.width / source.height,
    '--startup-split': `${source.split}%`,
    '--startup-fade': `${STARTUP_PREVIEW_FADE_MS}ms`,
  } as CSSProperties
  return (
    <div className={`startup-preview ${leaving ? 'is-leaving' : ''}`} style={style}>
      <div className="comparison-canvas">
        <div className="viewport-controls startup-preview-spacer" aria-hidden="true" inert>
          <span className="button button-secondary">{ZOOM_LABELS.zoomOut}</span>
          <span className="button button-secondary">{ZOOM_LABELS.zoomIn}</span>
          <span className="button button-secondary">{ZOOM_LABELS.fit}</span>
          <span className="button button-secondary">{ZOOM_LABELS.actual}</span>
          <span className="zoom-readout">{STARTUP_PREVIEW_READOUT_FILL}</span>
        </div>
        <div className="comparison-viewport startup-preview-viewport">
          <div className="startup-preview-figure">
            <img
              className="startup-preview-image"
              src={source.url}
              alt={STARTUP_PREVIEW_COPY.imageAlt}
              width={source.width}
              height={source.height}
              decoding="async"
            />
            <span className="startup-preview-scan" aria-hidden="true" />
            <span className="startup-preview-seam" aria-hidden="true" />
          </div>
          <div className="startup-preview-chip">
            <Progress label={STARTUP_PREVIEW_COPY.progress} />
          </div>
        </div>
        <div className="playback-controls startup-preview-spacer" aria-hidden="true" inert>
          <span className="button button-secondary">{PLAYBACK_LABELS.pause}</span>
          <input className="frame-scrubber" type="range" defaultValue={0} tabIndex={-1} />
          <span className="frame-readout">{STARTUP_PREVIEW_READOUT_FILL}</span>
        </div>
      </div>
    </div>
  )
}
