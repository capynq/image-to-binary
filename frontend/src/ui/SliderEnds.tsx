import type { CSSProperties } from 'react'
import { ZONE_CROWDS_START_BELOW, ZONE_FLUSH_END_ABOVE } from './SliderEnds.constants'

/** A captioned stretch of the track that runs from `from` to the track's end. */
export interface SliderZone {
  readonly label: string
  /** Where the zone starts along the thumb's travel, 0 to 1; below 0 it starts at the edge. */
  readonly from: number
}

export interface SliderEndsProps {
  /** What the track's start means, under its left end. */
  readonly start: string
  /** What the track's end means, under its right end. */
  readonly end: string
  /** An optional caption centred under the middle of the thumb's travel. */
  readonly middle?: string
  readonly zone?: SliderZone | null
}

/**
 * Short captions under a painted slider's track. They repeat what the paint shows, so the row is
 * hidden from assistive technology and leaves the slider's name and description unchanged. A zone
 * caption sits where its zone starts and drops the end caption it would collide with.
 */
export function SliderEnds({ start, end, middle, zone = null }: SliderEndsProps) {
  const hidesStart = zone !== null && zone.from < ZONE_CROWDS_START_BELOW
  const flushEnd = zone !== null && zone.from > ZONE_FLUSH_END_ABOVE
  return (
    <div className="slider-ends" aria-hidden="true">
      {!hidesStart && <span className="slider-end is-start">{start}</span>}
      {middle !== undefined && <span className="slider-end is-middle">{middle}</span>}
      {zone !== null && (
        <span
          className={flushEnd ? 'slider-end is-zone is-flush' : 'slider-end is-zone'}
          style={{ '--zone-from': zone.from } as CSSProperties}
        >
          {zone.label}
        </span>
      )}
      {!flushEnd && <span className="slider-end is-end">{end}</span>}
    </div>
  )
}
