import { useEffect } from 'react'
import type { StudioController } from './state/controller'
import { fetchStartupFile } from './startupSource'
import type { StartupSource } from './startupSource'
import type { ImportFlow } from './useImportFlow'

/**
 * Opens `source` once, through the normal import path, while the studio is still empty. A source
 * the user opened before the bytes arrived wins, and a failed fetch leaves the empty state as is.
 */
export function useStartupSource(
  source: StartupSource | null,
  controller: StudioController,
  openPreset: ImportFlow['openPreset'],
): void {
  useEffect(() => {
    if (source === null) return undefined
    const abort = new AbortController()
    void fetchStartupFile(source, abort.signal).then((file) => {
      if (file === null || abort.signal.aborted) return
      const current = controller.getSnapshot()
      if (current.status !== 'idle' || current.metadata !== null) return
      void openPreset(file, source.settings, source.view)
    })
    return () => abort.abort()
  }, [source, controller, openPreset])
}
