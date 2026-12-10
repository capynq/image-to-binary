import { copy } from './copy'
import { formatShare } from './metrics'
import type { PlaybackClock } from './playbackClock'
import { pointX, SPARK_GEOMETRY, sparklineLength, sparklineMax, sparklinePath } from './sparkline'
import { fillTemplate } from './template'
import { trackFrame } from './timeline'
import { useClockFrame, useClockFrameCount } from './usePlaybackClock'

export interface SparkSeries {
  readonly id: string
  readonly name: string
  readonly tone: 'before' | 'after'
  readonly values: ReadonlyArray<number>
  readonly mean: number
}

interface ChangeSparklineProps {
  readonly series: ReadonlyArray<SparkSeries>
  readonly clock: PlaybackClock
}

/** Per-frame change for up to two series on one shared axis, with a playhead on the shown frame. */
export default function ChangeSparkline({ series, clock }: ChangeSparklineProps) {
  const frame = useClockFrame(clock)
  const count = useClockFrameCount(clock)
  const values = series.map((entry) => entry.values)
  const max = sparklineMax(values)
  const length = sparklineLength(values)
  const live = count > 1 && length > 1
  const playhead = live ? pointX(trackFrame(frame, count, length), length, SPARK_GEOMETRY) : null
  const { width, height, padY } = SPARK_GEOMETRY
  const summary = series
    .map((entry) =>
      fillTemplate(copy.metrics.chartSummary, {
        series: entry.name,
        mean: formatShare(entry.mean),
      }),
    )
    .join(' ')

  return (
    <figure className="cmp-spark">
      <figcaption className="cmp-spark-caption">
        <span className="cmp-spark-title">{copy.metrics.chartTitle}</span>
        <ul className="cmp-legend">
          {series.map((entry) => {
            const current = entry.values[trackFrame(frame, count, entry.values.length)]
            const text =
              live && current !== undefined
                ? fillTemplate(copy.metrics.legendNow, { value: formatShare(current) })
                : fillTemplate(copy.metrics.legendMean, { value: formatShare(entry.mean) })
            return (
              <li key={entry.id} className="cmp-legend-item">
                <span className={`cmp-key cmp-key-${entry.tone}`} aria-hidden="true" />
                <span className="cmp-legend-name">{entry.name}</span>
                <span className="cmp-legend-value">{text}</span>
              </li>
            )
          })}
        </ul>
      </figcaption>
      <div className="cmp-spark-plot">
        <span className="cmp-axis cmp-axis-top" aria-hidden="true">
          {fillTemplate(copy.metrics.chartTop, { value: formatShare(max) })}
        </span>
        <span className="cmp-axis cmp-axis-bottom" aria-hidden="true">
          {copy.metrics.chartBottom}
        </span>
        <svg
          className="cmp-spark-svg"
          viewBox={`0 0 ${width} ${height}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={summary}
        >
          <line className="cmp-spark-grid" x1={0} x2={width} y1={padY} y2={padY} />
          <line
            className="cmp-spark-base"
            x1={0}
            x2={width}
            y1={height - padY}
            y2={height - padY}
          />
          {series.map((entry) => {
            const path = sparklinePath(entry.values, length, max, SPARK_GEOMETRY)
            return (
              <g key={entry.id}>
                <path className="cmp-spark-halo" d={path} vectorEffect="non-scaling-stroke" />
                <path
                  className={`cmp-spark-line cmp-line-${entry.tone}`}
                  d={path}
                  vectorEffect="non-scaling-stroke"
                />
              </g>
            )
          })}
          {playhead === null ? null : (
            <line
              className="cmp-spark-playhead"
              x1={playhead}
              x2={playhead}
              y1={0}
              y2={height}
              vectorEffect="non-scaling-stroke"
            />
          )}
        </svg>
      </div>
    </figure>
  )
}
