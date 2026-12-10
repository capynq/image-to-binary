import { previewParametersOf } from '../processing/types'
import type { PreviewArtifact, PreviewKind, StudioSettings } from '../processing/types'
import { ARTWORK_CACHE_BUDGET_BYTES, ARTWORK_CACHE_MAX_ENTRIES } from './artworkCache.constants'

/** Size bounds of an `ArtworkCache`; both count the shown artifact. */
export interface ArtworkCacheLimits {
  readonly budgetBytes: number
  readonly maxEntries: number
}

export const DEFAULT_ARTWORK_CACHE_LIMITS: ArtworkCacheLimits = Object.freeze({
  budgetBytes: ARTWORK_CACHE_BUDGET_BYTES,
  maxEntries: ARTWORK_CACHE_MAX_ENTRIES,
})

/**
 * Identifies one rendered artwork: the per-import `sourceToken`, the preview `kind` and every
 * field of `previewParametersOf(settings)`, the same mapping export sends. Two settings that
 * render differently therefore never share a key, and a new import never matches an old one.
 */
export function artworkCacheKey(
  sourceToken: number,
  kind: PreviewKind,
  settings: StudioSettings,
): string {
  return JSON.stringify([sourceToken, kind, previewParametersOf(settings)])
}

/**
 * Byte-bounded LRU of complete preview artifacts for one source, owned by one controller.
 *
 * The cache owns every artifact it holds and the one it was last asked to `present`. The
 * presented artifact is never evicted while it is presented, so a stale artwork still shown while a
 * newer render runs stays alive. Artifacts that leave the cache's ownership are returned to the
 * caller, which disposes them once nothing displays them; the cache never disposes anything.
 * Retained artifacts total at most `budgetBytes` and `maxEntries`; an artifact larger than the
 * budget is presented but not retained, so it is released as soon as it is replaced.
 */
export interface ArtworkCache {
  /** The artifact stored under `key`, or null. Does not change recency or the presented artifact. */
  peek(key: string): PreviewArtifact | null
  /**
   * Presents `artifact` under `key` (a fresh render or one from `peek`), makes it the most recently
   * used entry, and returns every artifact that left ownership: the previously presented one when
   * it is no longer retained, an entry `key` replaced, and entries evicted to meet the bounds.
   */
  present(key: string, artifact: PreviewArtifact): ReadonlyArray<PreviewArtifact>
  /** Forgets everything, the presented artifact included, and returns all of it for disposal. */
  clear(): ReadonlyArray<PreviewArtifact>
}

export function createArtworkCache(
  limits: ArtworkCacheLimits = DEFAULT_ARTWORK_CACHE_LIMITS,
): ArtworkCache {
  const entries = new Map<string, PreviewArtifact>()
  let retainedBytes = 0
  let presented: PreviewArtifact | null = null

  const retains = (artifact: PreviewArtifact): boolean => {
    for (const held of entries.values()) if (held === artifact) return true
    return false
  }

  const forget = (key: string): PreviewArtifact | null => {
    const held = entries.get(key)
    if (held === undefined) return null
    entries.delete(key)
    retainedBytes -= held.byteLength
    return held
  }

  const evict = (released: Set<PreviewArtifact>): void => {
    for (const [key, held] of entries) {
      if (entries.size <= limits.maxEntries && retainedBytes <= limits.budgetBytes) return
      if (held === presented) continue
      forget(key)
      released.add(held)
    }
  }

  return {
    peek: (key) => entries.get(key) ?? null,
    present(key, artifact) {
      const released = new Set<PreviewArtifact>()
      const previous = presented
      const replaced = forget(key)
      if (replaced !== null && replaced !== artifact) released.add(replaced)
      presented = artifact
      if (artifact.byteLength <= limits.budgetBytes) {
        entries.set(key, artifact)
        retainedBytes += artifact.byteLength
      }
      if (previous !== null && previous !== artifact && !retains(previous)) released.add(previous)
      evict(released)
      return [...released]
    },
    clear() {
      const released = new Set<PreviewArtifact>(entries.values())
      if (presented !== null) released.add(presented)
      entries.clear()
      retainedBytes = 0
      presented = null
      return [...released]
    },
  }
}
