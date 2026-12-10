import { FRAME_CACHE_BYTES, GIF_ERRORS, GIF_MIME } from './compare.constants'
import { cacheableFrames } from './frameBudget'
import { frameDurationMs } from './timeline'

/** Resolves true only when WebCodecs can decode GIF frames in this browser. */
export async function detectGifDecoding(): Promise<boolean> {
  if (typeof window === 'undefined' || !('ImageDecoder' in window)) return false
  try {
    return await ImageDecoder.isTypeSupported(GIF_MIME)
  } catch {
    return false
  }
}

function cancelled(): DOMException {
  return new DOMException(GIF_ERRORS.cancelled, 'AbortError')
}

function createDecoder(data: ImageBufferSource): ImageDecoder {
  const decoder = new ImageDecoder({ data, type: GIF_MIME })
  /* `completed` rejects when the decoder closes before all data arrives; nobody else awaits it. */
  decoder.completed.catch(() => undefined)
  return decoder
}

async function fetchGif(url: string, signal: AbortSignal): Promise<Response> {
  const response = await fetch(url, { signal })
  if (!response.ok) throw new Error(`${GIF_ERRORS.request} ${response.status}`)
  return response
}

/**
 * Decodes only the first frame of a GIF, reading the download as a stream and cancelling it
 * once that frame is ready. The caller owns and must close the returned bitmap.
 */
export async function decodeFirstFrame(url: string, signal: AbortSignal): Promise<ImageBitmap> {
  const download = new AbortController()
  const forward = () => download.abort()
  signal.addEventListener('abort', forward, { once: true })
  let decoder: ImageDecoder | null = null
  try {
    const response = await fetchGif(url, download.signal)
    decoder = createDecoder(response.body ?? (await response.arrayBuffer()))
    await decoder.tracks.ready
    const { image } = await decoder.decode({ frameIndex: 0 })
    try {
      return await createImageBitmap(image)
    } finally {
      image.close()
    }
  } finally {
    decoder?.close()
    download.abort()
    signal.removeEventListener('abort', forward)
  }
}

interface PaintTarget {
  readonly frame: number
  readonly context: CanvasRenderingContext2D
}

/**
 * Owns one decoded GIF: its `ImageDecoder`, the per-frame durations read from the decoded
 * frames, and the leading frames that fit `FRAME_CACHE_BYTES` as bitmaps. Later frames are
 * decoded again when shown. Painting is latest-wins: at most one decode runs, and a frame that
 * was superseded while decoding is never painted. `close` releases the decoder and every bitmap;
 * a closed track paints nothing.
 */
export class GifTrack {
  readonly width: number
  readonly height: number
  readonly durationsMs: ReadonlyArray<number>
  readonly #decoder: ImageDecoder
  readonly #cached: ReadonlyArray<ImageBitmap>
  #target: PaintTarget | null = null
  #painted = -1
  #busy = false
  #closed = false

  private constructor(
    decoder: ImageDecoder,
    width: number,
    height: number,
    durationsMs: ReadonlyArray<number>,
    cached: ReadonlyArray<ImageBitmap>,
  ) {
    this.#decoder = decoder
    this.width = width
    this.height = height
    this.durationsMs = durationsMs
    this.#cached = cached
  }

  get frameCount(): number {
    return this.durationsMs.length
  }

  /** Downloads and decodes every frame once; rejects on a failed request, decode or abort. */
  static async open(url: string, signal: AbortSignal): Promise<GifTrack> {
    const data = await (await fetchGif(url, signal)).arrayBuffer()
    if (signal.aborted) throw cancelled()
    const decoder = createDecoder(data)
    const cached: ImageBitmap[] = []
    try {
      await decoder.tracks.ready
      await decoder.completed
      const frameCount = decoder.tracks.selectedTrack?.frameCount ?? 0
      if (frameCount < 1) throw new Error(GIF_ERRORS.empty)
      const durations: number[] = []
      let width = 0
      let height = 0
      let keep = 0
      for (let index = 0; index < frameCount; index += 1) {
        if (signal.aborted) throw cancelled()
        const { image } = await decoder.decode({ frameIndex: index })
        try {
          if (index === 0) {
            width = image.displayWidth
            height = image.displayHeight
            keep = cacheableFrames(width, height, frameCount, FRAME_CACHE_BYTES)
          }
          durations.push(frameDurationMs(image.duration))
          if (index < keep) cached.push(await createImageBitmap(image))
        } finally {
          image.close()
        }
      }
      if (signal.aborted) throw cancelled()
      return new GifTrack(decoder, width, height, durations, cached)
    } catch (error) {
      decoder.close()
      for (const bitmap of cached) bitmap.close()
      throw error
    }
  }

  /** Paints `frame` (clamped) onto `context`, which must belong to a canvas of this size. */
  show(frame: number, context: CanvasRenderingContext2D): void {
    if (this.#closed) return
    const index = Math.min(Math.max(0, Math.trunc(frame)), this.frameCount - 1)
    if (index === this.#painted) {
      this.#target = null
      return
    }
    if (this.#target?.frame === index) return
    const bitmap = this.#cached[index]
    if (bitmap !== undefined) {
      this.#target = null
      this.#paint(context, bitmap, index)
      return
    }
    this.#target = { frame: index, context }
    if (!this.#busy) void this.#pump()
  }

  close(): void {
    if (this.#closed) return
    this.#closed = true
    this.#target = null
    this.#decoder.close()
    for (const bitmap of this.#cached) bitmap.close()
  }

  #paint(context: CanvasRenderingContext2D, image: CanvasImageSource, index: number): void {
    context.clearRect(0, 0, this.width, this.height)
    context.drawImage(image, 0, 0)
    this.#painted = index
  }

  async #pump(): Promise<void> {
    this.#busy = true
    try {
      while (this.#target !== null && !this.#closed) {
        const target = this.#target
        const { image } = await this.#decoder.decode({ frameIndex: target.frame })
        try {
          if (!this.#closed && this.#target?.frame === target.frame) {
            this.#target = null
            this.#paint(target.context, image, target.frame)
          }
        } finally {
          image.close()
        }
      }
    } catch {
      this.#target = null
    } finally {
      this.#busy = false
    }
  }
}
