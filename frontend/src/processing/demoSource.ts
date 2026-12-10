import { DEMO_IMAGE_NAME, DEMO_IMAGE_URL, DEMO_LOAD_FAILED_MESSAGE } from './demoSource.constants'
import type { EncodedImport } from './workerClient'

export type FetchDemoImage = (url: string) => Promise<Response>

/**
 * Fetches the encoded demo picture, which the worker then decodes exactly like an opened file.
 * Any network failure or non-success status rejects with {@link DEMO_LOAD_FAILED_MESSAGE}, so the
 * import reports an error instead of waiting for bytes that will not arrive.
 */
export async function loadEncodedDemo(fetchImage: FetchDemoImage): Promise<EncodedImport> {
  let bytes: ArrayBuffer
  try {
    const response = await fetchImage(DEMO_IMAGE_URL)
    if (!response.ok) throw new Error(`Demo picture request failed with status ${response.status}.`)
    bytes = await response.arrayBuffer()
  } catch (cause) {
    throw new Error(DEMO_LOAD_FAILED_MESSAGE, { cause })
  }
  return { name: DEMO_IMAGE_NAME, bytes }
}
