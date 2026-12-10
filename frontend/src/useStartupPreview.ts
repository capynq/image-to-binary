import { useEffect, useState } from 'react'
import { STARTUP_PREVIEW_FADE_MS } from './StartupPreview.constants'
import type { StudioSnapshot } from './processing/types'
import type { StartupFetch } from './useStartupSource'

/** `loading` shows the placeholder, `leaving` fades it over the ready view, `gone` is final. */
export type StartupPreviewPhase = 'loading' | 'leaving' | 'gone'

export interface StartupPreviewFacts {
  readonly fetch: StartupFetch
  readonly snapshot: StudioSnapshot
  /** The startup import is still the one the user is waiting for. */
  readonly presetPending: boolean
  /** The startup source is shown, in the view it asked for, with every frame decoded. */
  readonly revealed: boolean
}

function abandoned({ fetch, snapshot, presetPending }: StartupPreviewFacts): boolean {
  if (fetch === 'none' || fetch === 'dropped' || snapshot.status === 'error') return true
  if (fetch === 'fetching') return snapshot.status !== 'idle' || snapshot.metadata !== null
  return !presetPending
}

/**
 * The startup placeholder's one-way lifecycle. It stays up while the startup source is fetched,
 * imported and rendered, fades out once the view is ready, and goes at once when the fetch or the
 * import fails or the user opens, cancels, resets or switches away. It never comes back.
 */
export function useStartupPreview(facts: StartupPreviewFacts): StartupPreviewPhase {
  const [phase, setPhase] = useState<StartupPreviewPhase>(
    facts.fetch === 'none' ? 'gone' : 'loading',
  )
  const next: StartupPreviewPhase =
    phase !== 'loading' ? phase : abandoned(facts) ? 'gone' : facts.revealed ? 'leaving' : 'loading'

  useEffect(() => {
    if (next !== phase) setPhase(next)
  }, [next, phase])

  useEffect(() => {
    if (phase !== 'leaving') return undefined
    const timer = setTimeout(() => setPhase('gone'), STARTUP_PREVIEW_FADE_MS)
    return () => clearTimeout(timer)
  }, [phase])

  return next
}
