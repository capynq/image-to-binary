import { describe, expect, it } from 'vitest'
import type { PreviewArtifact, StudioSettings } from '../processing/types'
import { DEFAULT_SETTINGS } from '../processing/types'
import { artworkCacheKey, createArtworkCache } from './artworkCache'

function artifact(byteLength: number): PreviewArtifact {
  return { url: 'blob:x', width: 1, height: 1, byteLength, dispose: () => undefined }
}

const PERTURBATIONS: Readonly<{ [K in keyof StudioSettings]: StudioSettings[K] }> = {
  cellSize: DEFAULT_SETTINGS.cellSize + 1,
  fontSize: DEFAULT_SETTINGS.fontSize + 1,
  threshold: DEFAULT_SETTINGS.threshold + 1,
  mode: 'ascii',
  ramp: ' .#',
  foreground: '#ff00ff',
  background: '#101010',
  colorMode: 'source',
  contrast: DEFAULT_SETTINGS.contrast + 10,
  invert: !DEFAULT_SETTINGS.invert,
  steadiness: DEFAULT_SETTINGS.steadiness + 1,
  smoothing: DEFAULT_SETTINGS.smoothing + 1,
}

describe('artworkCacheKey', () => {
  it('perturbs a value for every settings field', () => {
    expect(Object.keys(PERTURBATIONS).sort()).toEqual(Object.keys(DEFAULT_SETTINGS).sort())
  })

  it.each(Object.keys(PERTURBATIONS) as Array<keyof StudioSettings>)(
    'changes when only %s changes',
    (field) => {
      const changed: StudioSettings = { ...DEFAULT_SETTINGS, [field]: PERTURBATIONS[field] }
      expect(changed[field]).not.toBe(DEFAULT_SETTINGS[field])
      expect(artworkCacheKey(1, 'artwork', changed)).not.toBe(
        artworkCacheKey(1, 'artwork', DEFAULT_SETTINGS),
      )
    },
  )

  it('is stable for equal settings and differs by source token and kind', () => {
    const key = artworkCacheKey(1, 'artwork', DEFAULT_SETTINGS)
    expect(artworkCacheKey(1, 'artwork', { ...DEFAULT_SETTINGS })).toBe(key)
    expect(artworkCacheKey(2, 'artwork', DEFAULT_SETTINGS)).not.toBe(key)
    expect(artworkCacheKey(1, 'original', DEFAULT_SETTINGS)).not.toBe(key)
  })
})

describe('artwork cache', () => {
  const limits = { budgetBytes: 100, maxEntries: 3 }

  it('returns a stored artifact by key and nothing for an unknown key', () => {
    const cache = createArtworkCache(limits)
    const one = artifact(10)
    expect(cache.present('a', one)).toEqual([])
    expect(cache.peek('a')).toBe(one)
    expect(cache.peek('b')).toBeNull()
  })

  it('releases the previously presented artifact only when it is no longer retained', () => {
    const cache = createArtworkCache(limits)
    const first = artifact(10)
    const second = artifact(10)
    expect(cache.present('a', first)).toEqual([])
    expect(cache.present('b', second)).toEqual([])
    expect(cache.peek('a')).toBe(first)
  })

  it('evicts the least recently used entry past the entry bound, never the presented one', () => {
    const cache = createArtworkCache(limits)
    const entries = Array.from({ length: 3 }, () => artifact(10))
    entries.forEach((entry, index) => cache.present(String(index), entry))
    cache.present('0', entries[0] as PreviewArtifact)
    const fourth = artifact(10)
    expect(cache.present('3', fourth)).toEqual([entries[1]])
    expect(cache.peek('1')).toBeNull()
    expect(cache.peek('0')).toBe(entries[0])
    expect(cache.peek('3')).toBe(fourth)
  })

  it('evicts by encoded bytes', () => {
    const cache = createArtworkCache(limits)
    const a = artifact(60)
    const b = artifact(30)
    const c = artifact(30)
    cache.present('a', a)
    cache.present('b', b)
    expect(cache.present('c', c)).toEqual([a])
    expect(cache.peek('a')).toBeNull()
  })

  it('never evicts the presented artifact, even when a stale one outlives newer renders', () => {
    const cache = createArtworkCache({ budgetBytes: 100, maxEntries: 1 })
    const shown = artifact(10)
    cache.present('shown', shown)
    expect(cache.peek('shown')).toBe(shown)
    const next = artifact(10)
    expect(cache.present('next', next)).toEqual([shown])
    expect(cache.peek('next')).toBe(next)
  })

  it('presents an artifact larger than the budget without retaining it, and releases it on replacement', () => {
    const cache = createArtworkCache(limits)
    const huge = artifact(500)
    expect(cache.present('huge', huge)).toEqual([])
    expect(cache.peek('huge')).toBeNull()
    const next = artifact(10)
    expect(cache.present('next', next)).toEqual([huge])
  })

  it('releases the artifact a key replaces, and presenting a peeked artifact releases nothing', () => {
    const cache = createArtworkCache(limits)
    const old = artifact(10)
    const fresh = artifact(10)
    cache.present('a', old)
    expect(cache.present('a', fresh)).toEqual([old])
    const other = artifact(10)
    cache.present('b', other)
    expect(cache.present('a', fresh)).toEqual([])
  })

  it('clear returns every owned artifact, the presented one included, exactly once', () => {
    const cache = createArtworkCache(limits)
    const huge = artifact(500)
    const small = artifact(10)
    cache.present('small', small)
    cache.present('huge', huge)
    expect(new Set(cache.clear())).toEqual(new Set([small, huge]))
    expect(cache.clear()).toEqual([])
    expect(cache.peek('small')).toBeNull()
  })
})
