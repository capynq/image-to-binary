import en from '../locales/en.json'

export const copy = en.compare

export interface SampleText {
  readonly name: string
  readonly note: string
}

export interface VariantText {
  readonly name: string
  /** Short place in the progression, e.g. "Step 2"; empty when the variant has none. */
  readonly step: string
  readonly description: string
}

export interface CardText {
  readonly id: string
  readonly title: string
  readonly body: string
}

const samples: Readonly<Record<string, SampleText | undefined>> = copy.samples
const variants: Readonly<Record<string, VariantText | undefined>> = copy.variants

/** Copy for a sample; an id without copy shows the id itself and no note. */
export function sampleText(id: string): SampleText {
  return samples[id] ?? { name: id, note: '' }
}

/** Copy for a variant; an id without copy shows the manifest label, no step and no description. */
export function variantText(id: string, label: string): VariantText {
  return variants[id] ?? { name: label, step: '', description: '' }
}
