import { copy } from './copy'
import type { CompareVariant } from './manifest'
import { compareChange, compareSize, formatFactor } from './metrics'
import type { ChangeComparison, SizeChange } from './metrics'
import { fillTemplate } from './template'

export function sizeHeadline(change: SizeChange): string {
  if (change.kind === 'same') return copy.metrics.sizeSame
  const template = change.kind === 'smaller' ? copy.metrics.sizeSmaller : copy.metrics.sizeLarger
  return fillTemplate(template, { percent: change.percent })
}

export function changeHeadline(change: ChangeComparison): string {
  if (change.kind === 'same') return copy.metrics.changeSame
  if (change.kind === 'still') return copy.metrics.still
  const template = change.kind === 'calmer' ? copy.metrics.calmer : copy.metrics.busier
  return fillTemplate(template, { factor: formatFactor(change.factor) })
}

/** One line for a technique option, e.g. "58% smaller, 5.6× calmer"; null without a baseline. */
export function techniqueSummary(
  before: CompareVariant | undefined,
  after: CompareVariant,
): string | null {
  if (before === undefined) return null
  const parts: string[] = []
  const size = compareSize(before.bytes, after.bytes)
  const change = compareChange(before.meanChange, after.meanChange)
  if (change !== null) parts.push(changeHeadline(change))
  if (size !== null) parts.push(sizeHeadline(size))
  return parts.length === 0 ? null : parts.join(copy.metrics.summarySeparator)
}
