import { useId } from 'react'
import ChangeSparkline from './ChangeSparkline'
import type { SparkSeries } from './ChangeSparkline'
import { copy } from './copy'
import type { CompareVariant } from './manifest'
import { changeHeadline, sizeHeadline } from './metricText'
import { compareChange, compareSize, formatKilobytes, formatShare } from './metrics'
import type { PlaybackClock } from './playbackClock'
import { fillTemplate } from './template'

interface ChangeMetricsProps {
  readonly before: CompareVariant | undefined
  readonly beforeName: string
  readonly after: CompareVariant | undefined
  readonly afterName: string
  readonly clock: PlaybackClock
}

/** Size and change rate of the technique against the baseline; absent variants show nothing. */
export default function ChangeMetrics({
  before,
  beforeName,
  after,
  afterName,
  clock,
}: ChangeMetricsProps) {
  const headingId = useId()
  const size = before && after ? compareSize(before.bytes, after.bytes) : null
  const change = before && after ? compareChange(before.meanChange, after.meanChange) : null
  const series: SparkSeries[] = []
  if (before) {
    series.push({
      id: before.id,
      name: beforeName,
      tone: 'before',
      values: before.perFrameChange,
      mean: before.meanChange,
    })
  }
  if (after) {
    series.push({
      id: after.id,
      name: afterName,
      tone: 'after',
      values: after.perFrameChange,
      mean: after.meanChange,
    })
  }
  if (series.length === 0) return null

  return (
    <section className="cmp-metrics" aria-labelledby={headingId}>
      <h3 id={headingId} className="cmp-metrics-heading">
        {copy.metrics.heading}
      </h3>
      <div className="cmp-readings">
        {before && after && change ? (
          <dl className="cmp-reading">
            <dt className="cmp-reading-label">{copy.metrics.change}</dt>
            <dd className="cmp-reading-value">{changeHeadline(change)}</dd>
            <dd className="cmp-reading-detail">
              {fillTemplate(copy.metrics.changeDetail, {
                before: formatShare(before.meanChange),
                after: formatShare(after.meanChange),
                name: afterName,
              })}
            </dd>
          </dl>
        ) : null}
        {before && after && size ? (
          <dl className="cmp-reading">
            <dt className="cmp-reading-label">{copy.metrics.size}</dt>
            <dd className="cmp-reading-value">{sizeHeadline(size)}</dd>
            <dd className="cmp-reading-detail">
              {fillTemplate(copy.metrics.sizeDetail, {
                before: formatKilobytes(before.bytes),
                after: formatKilobytes(after.bytes),
                name: afterName,
              })}
            </dd>
          </dl>
        ) : null}
        <ChangeSparkline series={series} clock={clock} />
      </div>
    </section>
  )
}
