import { useEffect, useState } from 'react'
import type { StudioController } from './state/controller'
import { fetchStartupFile } from './startupSource'
import type { StartupSource } from './startupSource'
import type { ImportFlow } from './useImportFlow'

/**
 * Where the startup source stands: `none` without one, `fetching` until the bytes arrive, `opened`
 * once they were handed to the import, and `dropped` when the fetch failed or the user got there first.
 */
export type StartupFetch = 'none' | 'fetching' | 'opened' | 'dropped'

/**
 * Opens `source` once, through the normal import path, while the studio is still empty. A source
 * the user opened before the bytes arrived wins, and a failed fetch leaves the empty state as is.
 */
export function useStartupSource(
  source: StartupSource | null,
  controller: StudioController,
  openPreset: ImportFlow['openPreset'],
): StartupFetch {
  const [phase, setPhase] = useState<StartupFetch>(source === null ? 'none' : 'fetching')
  useEffect(() => {
    if (source === null) return undefined
    const abort = new AbortController()
    void fetchStartupFile(source, abort.signal).then((file) => {
      if (abort.signal.aborted) return
      const current = controller.getSnapshot()
      if (file === null || current.status !== 'idle' || current.metadata !== null) {
        setPhase('dropped')
        return
      }
      setPhase('opened')
      void openPreset(file, source.settings, source.view)
    })
    return () => abort.abort()
  }, [source, controller, openPreset])
  return phase
}
