import { describe, expect, it } from 'vitest'
import { findVariant, parseManifest, sourceAssetUrl, variantAssetUrl } from './manifest'

function variant(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    label: `${id} label`,
    file: `${id}.gif`,
    heatmap: `${id}-changes.gif`,
    bytes: 1000,
    width: 40,
    height: 30,
    frames: 3,
    meanChange: 0.25,
    perFrameChange: [0, 0.3, 0.45],
    ...overrides,
  }
}

function sample(id: string, variants: unknown[], overrides: Record<string, unknown> = {}) {
  return {
    id,
    file: `${id}.gif`,
    width: 40,
    height: 30,
    frames: 3,
    bytes: 2000,
    variants,
    ...overrides,
  }
}

describe('parseManifest', () => {
  it('accepts a well-formed manifest', () => {
    const result = parseManifest({ samples: [sample('candle-flame', [variant('before')])] })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const [parsed] = result.manifest.samples
    expect(parsed?.id).toBe('candle-flame')
    expect(parsed?.variants.map((entry) => entry.id)).toEqual(['before'])
    expect(parsed?.variants[0]?.perFrameChange).toEqual([0, 0.3, 0.45])
  })

  it('rejects documents without a samples array', () => {
    expect(parseManifest(null)).toEqual({ ok: false, reason: 'shape' })
    expect(parseManifest([])).toEqual({ ok: false, reason: 'shape' })
    expect(parseManifest({ samples: {} })).toEqual({ ok: false, reason: 'shape' })
  })

  it('reports empty when no sample survives', () => {
    expect(parseManifest({ samples: [] })).toEqual({ ok: false, reason: 'empty' })
    expect(parseManifest({ samples: [{ id: 'x' }] })).toEqual({ ok: false, reason: 'empty' })
  })

  it('drops malformed and repeated variants but keeps the sample', () => {
    const result = parseManifest({
      samples: [
        sample('race-horse', [
          variant('before'),
          variant('steady', { bytes: -1 }),
          variant('smooth', { perFrameChange: [0, 'x'] }),
          variant('contour', { file: '../escape.gif' }),
          variant('before', { bytes: 5 }),
          'not an object',
          variant('steady-2', { heatmap: '/absolute.gif' }),
        ]),
      ],
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const variants = result.manifest.samples[0]?.variants ?? []
    expect(variants.map((entry) => entry.id)).toEqual(['before'])
    expect(variants[0]?.bytes).toBe(1000)
  })

  it('keeps a sample whose variants are missing or not an array', () => {
    const result = parseManifest({
      samples: [sample('earth-spin', []), { ...sample('a', []), variants: 3 }],
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.manifest.samples.map((entry) => entry.variants.length)).toEqual([0, 0])
  })

  it('drops malformed and repeated samples', () => {
    const result = parseManifest({
      samples: [
        sample('one', []),
        sample('one', [variant('before')]),
        sample('bad id', []),
        sample('two', [], { width: 0 }),
        sample('three', [], { file: 'https://example.com/x.gif' }),
      ],
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.manifest.samples.map((entry) => entry.id)).toEqual(['one'])
    expect(result.manifest.samples[0]?.variants).toEqual([])
  })

  it('accepts a site-absolute source path but not a protocol-relative one', () => {
    const result = parseManifest({
      samples: [
        sample('kitten', [], { file: '/demo/kitten.gif' }),
        sample('remote', [], { file: '//example.com/x.gif' }),
      ],
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    expect(result.manifest.samples.map((entry) => entry.file)).toEqual(['/demo/kitten.gif'])
  })

  it('clamps shares to 0..1 and falls back to the id for a missing label', () => {
    const result = parseManifest({
      samples: [
        sample('s', [
          variant('steady', { label: '  ', meanChange: 1.5, perFrameChange: [-0.2, 2] }),
        ]),
      ],
    })
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const parsed = result.manifest.samples[0]?.variants[0]
    expect(parsed?.label).toBe('steady')
    expect(parsed?.meanChange).toBe(1)
    expect(parsed?.perFrameChange).toEqual([0, 1])
  })

  it('rejects non-finite numbers', () => {
    const result = parseManifest({
      samples: [sample('s', [variant('before', { meanChange: Number.NaN })])],
    })
    expect(result.ok && result.manifest.samples[0]?.variants).toEqual([])
  })
})

describe('findVariant', () => {
  it('finds by id and tolerates a missing id', () => {
    const result = parseManifest({ samples: [sample('s', [variant('before'), variant('steady')])] })
    if (!result.ok) throw new Error('fixture must parse')
    const parsed = result.manifest.samples[0]
    if (!parsed) throw new Error('fixture must have a sample')
    expect(findVariant(parsed, 'steady')?.id).toBe('steady')
    expect(findVariant(parsed, 'contour')).toBeUndefined()
    expect(findVariant(parsed, null)).toBeUndefined()
  })
})

describe('asset URLs', () => {
  it('resolves bare variant paths inside the sample folder', () => {
    expect(variantAssetUrl('candle-flame', 'before.gif')).toBe('/compare/candle-flame/before.gif')
    expect(variantAssetUrl('candle-flame', 'before-changes.gif')).toBe(
      '/compare/candle-flame/before-changes.gif',
    )
  })

  it('accepts variant paths already relative to the manifest folder', () => {
    expect(variantAssetUrl('candle-flame', 'candle-flame/before.gif')).toBe(
      '/compare/candle-flame/before.gif',
    )
  })

  it('resolves a bare source name in the shared sources folder', () => {
    expect(sourceAssetUrl({ id: 'race-horse', file: 'race-horse.gif' })).toBe(
      '/compare/sources/race-horse.gif',
    )
  })

  it('resolves a source copy inside the sample folder', () => {
    expect(sourceAssetUrl({ id: 'race-horse', file: 'race-horse/source.gif' })).toBe(
      '/compare/race-horse/source.gif',
    )
  })

  it('keeps a site-absolute source path', () => {
    expect(sourceAssetUrl({ id: 'kitten-knight', file: '/demo/kitten-knight.gif' })).toBe(
      '/demo/kitten-knight.gif',
    )
  })
})
