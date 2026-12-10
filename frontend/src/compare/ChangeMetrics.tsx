import { useId } from 'react'
import ChangeSparkline from './ChangeSparkline'
import type { SparkSeries } from './ChangeSparkline'
import { copy } from './copy'
import { ownReadings, ownScaleNote, relativeReadings } from './metricText'
import type { NamedVariant, ReadingText } from './metricText'
import type { PlaybackClock } from './playbackClock'
import Reading from './Reading'

interface ChangeMetricsProps {
  readonly before: NamedVariant | undefined
  readonly after: NamedVariant | undefined
  /** False when the technique is a different style or size, so it is never scored against `before`. */
  readonly likeForLike: boolean
  /** The step the technique builds on, when the sample has it. */
  readonly step: NamedVariant | undefined
  readonly clock: PlaybackClock
}

/**
 * The technique's change rate and size: against the baseline, and against the step it builds on,
 * when like-for-like; its own numbers with a short note otherwise. Absent variants show nothing.
 */
export default function ChangeMetrics({
  before,
  after,
  likeForLike,
  step,
  clock,
}: ChangeMetricsProps) {
  const headingId = useId()
  const lines: SparkSeries[] = (
    [
      [before, 'before'],
      [after, 'after'],
    ] as const
  ).flatMap(([entry, tone]) =>
    entry === undefined
      ? []
      : [
          {
            id: entry.variant.id,
            name: entry.name,
            tone,
            values: entry.variant.perFrameChange,
            mean: entry.variant.meanChange,
          },
        ],
  )
  if (lines.length === 0) return null
  let readings: ReadingText[] = []
  if (after && !likeForLike) readings = ownReadings(after)
  else if (after && before) readings = relativeReadings(before, after, step)
  const note = after && before && !likeForLike ? ownScaleNote(before, after) : null

  return (
    <section className="cmp-metrics" aria-labelledby={headingId}>
      <h3 id={headingId} className="cmp-metrics-heading">
        {copy.metrics.heading}
      </h3>
      {note === null ? null : <p className="cmp-metrics-note">{note}</p>}
      <div className="cmp-readings">
        {readings.map((reading) => (
          <Reading key={reading.id} reading={reading} />
        ))}
        <ChangeSparkline series={lines} clock={clock} />
      </div>
    </section>
  )
}
