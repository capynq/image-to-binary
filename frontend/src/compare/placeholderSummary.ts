import { BASELINE_VARIANT, PLACEHOLDER_SUMMARY_VALUES } from './compare.constants'
import { copy, variantText } from './copy'
import { fillTemplate } from './template'

/**
 * Stand-in text for a technique's summary line, built from the same templates as the loaded line:
 * against the baseline when like-for-like, else a style's own numbers. Only sizes a hidden bar.
 */
export function placeholderSummary(likeForLike: boolean): string {
  const values = PLACEHOLDER_SUMMARY_VALUES
  if (!likeForLike) {
    return fillTemplate(copy.metrics.ownSummary, { size: values.size, share: values.share })
  }
  return fillTemplate(copy.metrics.summaryBaseline, {
    name: variantText(BASELINE_VARIANT, BASELINE_VARIANT).name,
    summary: [
      fillTemplate(copy.metrics.calmer, { factor: values.factor }),
      fillTemplate(copy.metrics.sizeSmaller, { percent: values.percent }),
    ].join(copy.metrics.summarySeparator),
  })
}
