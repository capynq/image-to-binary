import type { ReadingText } from './metricText'

interface ReadingProps {
  readonly reading: ReadingText
}

export default function Reading({ reading }: ReadingProps) {
  return (
    <dl className="cmp-reading">
      <dt className="cmp-reading-label">{reading.label}</dt>
      <dd className="cmp-reading-value">{reading.value}</dd>
      <dd className="cmp-reading-detail">{reading.detail}</dd>
      {reading.step === null ? null : <dd className="cmp-reading-step">{reading.step}</dd>}
    </dl>
  )
}
