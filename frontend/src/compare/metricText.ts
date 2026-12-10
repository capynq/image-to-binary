import { copy, variantText } from './copy'
import type { CompareVariant } from './manifest'
import { compareChange, compareSize, formatFactor, formatKilobytes, formatShare } from './metrics'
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

/** What one step adds to the step it builds on, named `name`, e.g. "4.1× calmer than X alone". */
export function stepChangeLine(change: ChangeComparison, name: string): string {
  if (change.kind === 'same') return fillTemplate(copy.metrics.stepChangeSame, { name })
  if (change.kind === 'still') return fillTemplate(copy.metrics.stepStill, { name })
  const template = change.kind === 'calmer' ? copy.metrics.stepCalmer : copy.metrics.stepBusier
  return fillTemplate(template, { factor: formatFactor(change.factor), name })
}

export function stepSizeLine(change: SizeChange, name: string): string {
  if (change.kind === 'same') return fillTemplate(copy.metrics.stepSizeSame, { name })
  const template = change.kind === 'smaller' ? copy.metrics.stepSmaller : copy.metrics.stepLarger
  return fillTemplate(template, { percent: change.percent, name })
}

/** A variant's own numbers, for a technique that is not like-for-like with the baseline. */
export function ownSummary(variant: CompareVariant): string {
  return fillTemplate(copy.metrics.ownSummary, {
    size: formatKilobytes(variant.bytes),
    share: formatShare(variant.meanChange),
  })
}

/**
 * One line for a technique option: against the baseline when like-for-like, naming it, e.g.
 * "vs Before: 5.6× calmer · 58% smaller", else the variant's own numbers. Null when a
 * like-for-like technique has no usable baseline.
 */
export function techniqueSummary(
  before: CompareVariant | undefined,
  after: CompareVariant,
  likeForLike: boolean,
): string | null {
  if (!likeForLike) return ownSummary(after)
  if (before === undefined) return null
  const parts: string[] = []
  const size = compareSize(before.bytes, after.bytes)
  const change = compareChange(before.meanChange, after.meanChange)
  if (change !== null) parts.push(changeHeadline(change))
  if (size !== null) parts.push(sizeHeadline(size))
  if (parts.length === 0) return null
  return fillTemplate(copy.metrics.summaryBaseline, {
    name: variantText(before.id, before.label).name,
    summary: parts.join(copy.metrics.summarySeparator),
  })
}

export interface NamedVariant {
  readonly variant: CompareVariant
  readonly name: string
}

/** Pairs a variant with its display name; undefined stays undefined. */
export function namedVariant(variant: CompareVariant | undefined): NamedVariant | undefined {
  return variant === undefined
    ? undefined
    : { variant, name: variantText(variant.id, variant.label).name }
}

export interface ReadingText {
  readonly id: 'change' | 'size'
  readonly label: string
  readonly value: string
  readonly detail: string
  /** What the technique's own step adds, or null when it builds on no other step. */
  readonly step: string | null
}

/** Change and size against the baseline, plus each against `step` when given. */
export function relativeReadings(
  before: NamedVariant,
  after: NamedVariant,
  step: NamedVariant | undefined,
): ReadingText[] {
  const readings: ReadingText[] = []
  const change = compareChange(before.variant.meanChange, after.variant.meanChange)
  if (change !== null) {
    const stepChange = step && compareChange(step.variant.meanChange, after.variant.meanChange)
    readings.push({
      id: 'change',
      label: copy.metrics.change,
      value: changeHeadline(change),
      detail: fillTemplate(copy.metrics.changeDetail, {
        before: formatShare(before.variant.meanChange),
        after: formatShare(after.variant.meanChange),
        name: after.name,
      }),
      step: step && stepChange ? stepChangeLine(stepChange, step.name) : null,
    })
  }
  const size = compareSize(before.variant.bytes, after.variant.bytes)
  if (size !== null) {
    const stepSize = step && compareSize(step.variant.bytes, after.variant.bytes)
    readings.push({
      id: 'size',
      label: copy.metrics.size,
      value: sizeHeadline(size),
      detail: fillTemplate(copy.metrics.sizeDetail, {
        before: formatKilobytes(before.variant.bytes),
        after: formatKilobytes(after.variant.bytes),
        name: after.name,
      }),
      step: step && stepSize ? stepSizeLine(stepSize, step.name) : null,
    })
  }
  return readings
}

/** A variant's own change share and size, with no ratio against anything. */
export function ownReadings(after: NamedVariant): ReadingText[] {
  return [
    {
      id: 'change',
      label: copy.metrics.change,
      value: fillTemplate(copy.metrics.ownShare, { value: formatShare(after.variant.meanChange) }),
      detail: fillTemplate(copy.metrics.ownChangeDetail, { name: after.name }),
      step: null,
    },
    {
      id: 'size',
      label: copy.metrics.size,
      value: fillTemplate(copy.metrics.ownSize, { value: formatKilobytes(after.variant.bytes) }),
      detail: fillTemplate(copy.metrics.ownSizeDetail, { name: after.name }),
      step: null,
    },
  ]
}

/** Why a technique is not scored against the baseline, naming both output sizes. */
export function ownScaleNote(before: NamedVariant, after: NamedVariant): string {
  return fillTemplate(copy.metrics.ownScaleNote, {
    name: after.name,
    width: after.variant.width,
    height: after.variant.height,
    beforeWidth: before.variant.width,
    beforeHeight: before.variant.height,
    before: before.name,
  })
}
