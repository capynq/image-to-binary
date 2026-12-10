import { COMPARE_ROOT, SOURCES_DIR } from './compare.constants'

export interface CompareVariant {
  readonly id: string
  readonly label: string
  readonly file: string
  readonly heatmap: string
  readonly bytes: number
  readonly width: number
  readonly height: number
  readonly frames: number
  /** Mean share, 0..1, of pixels that differ from the previous frame. */
  readonly meanChange: number
  /** Per-frame shares, 0..1; the length need not equal `frames`. */
  readonly perFrameChange: ReadonlyArray<number>
}

export interface CompareSample {
  readonly id: string
  readonly file: string
  readonly width: number
  readonly height: number
  readonly frames: number
  readonly bytes: number
  readonly variants: ReadonlyArray<CompareVariant>
}

export interface CompareManifest {
  readonly samples: ReadonlyArray<CompareSample>
}

export type ManifestResult =
  | { readonly ok: true; readonly manifest: CompareManifest }
  | { readonly ok: false; readonly reason: 'shape' | 'empty' }

type Fields = Readonly<Record<string, unknown>>

const SEGMENT = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/
const RELATIVE_PATH = /^(?:[A-Za-z0-9_][A-Za-z0-9._-]*\/)*[A-Za-z0-9_][A-Za-z0-9._-]*$/

function fields(value: unknown): Fields | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Fields)
    : null
}

function segment(value: unknown): string | null {
  return typeof value === 'string' && SEGMENT.test(value) ? value : null
}

function relativePath(value: unknown): string | null {
  return typeof value === 'string' && RELATIVE_PATH.test(value) ? value : null
}

function sourcePath(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const local = value.startsWith('/') ? value.slice(1) : value
  return RELATIVE_PATH.test(local) ? value : null
}

function count(value: unknown, minimum: number): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= minimum ? value : null
}

function share(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  return Math.min(1, Math.max(0, value))
}

function shares(value: unknown): ReadonlyArray<number> | null {
  if (!Array.isArray(value)) return null
  const parsed: number[] = []
  for (const entry of value) {
    const next = share(entry)
    if (next === null) return null
    parsed.push(next)
  }
  return parsed
}

function parseVariant(value: unknown): CompareVariant | null {
  const raw = fields(value)
  if (raw === null) return null
  const id = segment(raw.id)
  const file = relativePath(raw.file)
  const heatmap = relativePath(raw.heatmap)
  const bytes = count(raw.bytes, 0)
  const width = count(raw.width, 1)
  const height = count(raw.height, 1)
  const frames = count(raw.frames, 1)
  const meanChange = share(raw.meanChange)
  const perFrameChange = shares(raw.perFrameChange)
  if (
    id === null ||
    file === null ||
    heatmap === null ||
    bytes === null ||
    width === null ||
    height === null ||
    frames === null ||
    meanChange === null ||
    perFrameChange === null
  ) {
    return null
  }
  const label = typeof raw.label === 'string' && raw.label.trim() !== '' ? raw.label : id
  return { id, label, file, heatmap, bytes, width, height, frames, meanChange, perFrameChange }
}

function parseSample(value: unknown): CompareSample | null {
  const raw = fields(value)
  if (raw === null) return null
  const id = segment(raw.id)
  const file = sourcePath(raw.file)
  const width = count(raw.width, 1)
  const height = count(raw.height, 1)
  const frames = count(raw.frames, 1)
  const bytes = count(raw.bytes, 0)
  if (id === null || file === null || width === null || height === null) return null
  if (frames === null || bytes === null) return null
  const variants: CompareVariant[] = []
  for (const entry of Array.isArray(raw.variants) ? raw.variants : []) {
    const variant = parseVariant(entry)
    if (variant !== null && variants.every((known) => known.id !== variant.id)) {
      variants.push(variant)
    }
  }
  return { id, file, width, height, frames, bytes, variants }
}

/**
 * Validates an untrusted manifest. Malformed samples and variants, and repeated ids, are
 * dropped rather than failing the page; shares are clamped to 0..1. Fails with `shape` when the
 * document has no `samples` array and with `empty` when no sample survives.
 */
export function parseManifest(value: unknown): ManifestResult {
  const raw = fields(value)
  if (raw === null || !Array.isArray(raw.samples)) return { ok: false, reason: 'shape' }
  const samples: CompareSample[] = []
  for (const entry of raw.samples) {
    const sample = parseSample(entry)
    if (sample !== null && samples.every((known) => known.id !== sample.id)) {
      samples.push(sample)
    }
  }
  if (samples.length === 0) return { ok: false, reason: 'empty' }
  return { ok: true, manifest: { samples } }
}

export function findVariant(
  sample: CompareSample,
  id: string | null | undefined,
): CompareVariant | undefined {
  return id === null || id === undefined
    ? undefined
    : sample.variants.find((variant) => variant.id === id)
}

function withinSample(sampleId: string, path: string): boolean {
  return path.startsWith(`${sampleId}/`)
}

/**
 * Resolves a variant's `file` or `heatmap`. Paths are relative to the sample's folder; a path
 * that already starts with the sample id is taken as relative to the manifest folder instead.
 */
export function variantAssetUrl(sampleId: string, path: string): string {
  const relative = withinSample(sampleId, path) ? path : `${sampleId}/${path}`
  return `${COMPARE_ROOT}/${relative}`
}

/**
 * Resolves the original GIF: a site-absolute path is used as is, a bare name lives in the shared
 * sources folder, and a path that starts with the sample id is a copy inside the sample's folder.
 */
export function sourceAssetUrl(sample: Pick<CompareSample, 'id' | 'file'>): string {
  if (sample.file.startsWith('/')) return sample.file
  const relative = withinSample(sample.id, sample.file)
    ? sample.file
    : `${SOURCES_DIR}/${sample.file}`
  return `${COMPARE_ROOT}/${relative}`
}
