import type { ViewMode } from './comparisonGeometry'
import type { StudioSettings } from './processing/types'

/** A source the browser studio opens by itself at startup, with the look it is shown in. */
export interface StartupSource {
  /** Same-origin URL of the encoded image. */
  readonly url: string
  /** File name the import reports, as if the image had been opened. */
  readonly name: string
  readonly type: string
  /** Pixel size of the image, so its loading placeholder takes the place the view will fill. */
  readonly width: number
  readonly height: number
  readonly settings: StudioSettings
  readonly view: ViewMode
  /** Divider position of the split view, in percent, while this source is shown. */
  readonly split: number
}

export type FetchBytes = (url: string, init: { readonly signal: AbortSignal }) => Promise<Response>

/** Fetches the startup image as a `File`; resolves null on any failure, including an abort. */
export async function fetchStartupFile(
  source: StartupSource,
  signal: AbortSignal,
  fetchBytes: FetchBytes = (url, init) => fetch(url, init),
): Promise<File | null> {
  try {
    const response = await fetchBytes(source.url, { signal })
    if (!response.ok) return null
    const blob = await response.blob()
    return new File([blob], source.name, { type: source.type })
  } catch {
    return null
  }
}
