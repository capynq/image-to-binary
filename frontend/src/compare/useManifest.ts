import { useEffect, useState } from 'react'
import { MANIFEST_URL } from './compare.constants'
import { parseManifest } from './manifest'
import type { CompareManifest } from './manifest'

export type ManifestState =
  | { readonly status: 'loading' | 'failed' | 'empty' }
  | { readonly status: 'ready'; readonly manifest: CompareManifest }

/** Fetches and validates the comparison manifest once; a request in flight is aborted on unmount. */
export function useManifest(url: string = MANIFEST_URL): ManifestState {
  const [state, setState] = useState<ManifestState>({ status: 'loading' })
  useEffect(() => {
    const controller = new AbortController()
    fetch(url, { signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error(`${response.status}`)
        return response.json() as Promise<unknown>
      })
      .then(
        (body) => {
          const result = parseManifest(body)
          if (result.ok) setState({ status: 'ready', manifest: result.manifest })
          else setState({ status: result.reason === 'empty' ? 'empty' : 'failed' })
        },
        () => {
          if (!controller.signal.aborted) setState({ status: 'failed' })
        },
      )
    return () => controller.abort()
  }, [url])
  return state
}
