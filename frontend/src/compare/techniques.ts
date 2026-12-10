import { TECHNIQUE_TRAITS, TECHNIQUE_VARIANTS } from './compare.constants'
import type { TechniqueId } from './compare.constants'
import { findVariant } from './manifest'
import type { CompareSample, CompareVariant } from './manifest'

/** Techniques present in the sample, in the fixed display order. */
export function availableTechniques(sample: CompareSample): ReadonlyArray<TechniqueId> {
  return TECHNIQUE_VARIANTS.filter((id) => findVariant(sample, id) !== undefined)
}

/** The preferred technique when the sample has it, else the first available, else null. */
export function resolveTechnique(
  sample: CompareSample,
  preferred: TechniqueId,
): TechniqueId | null {
  const available = availableTechniques(sample)
  return available.includes(preferred) ? preferred : (available[0] ?? null)
}

/** The variant of the step `id` builds on, when it has one and the sample includes it. */
export function stepBase(
  sample: CompareSample,
  id: TechniqueId | null,
): CompareVariant | undefined {
  const base = id === null ? null : TECHNIQUE_TRAITS[id].buildsOn
  return base === null ? undefined : findVariant(sample, base)
}
