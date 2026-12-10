import { describe, expect, it } from 'vitest'
import type {
  ExportArtifact,
  ImportedResult,
  ImportedSource,
  JobContext,
  PreviewArtifact,
  PreviewKind,
  ProcessingAdapter,
  ProcessingSession,
  StudioSettings,
} from '../processing/types'
import { DEFAULT_SETTINGS } from '../processing/types'
import { ARTWORK_CACHE_MAX_ENTRIES } from './artworkCache.constants'
import { createStudioController } from './controller'
import type { StudioController } from './controller'

interface Harness {
  readonly adapter: ProcessingAdapter
  readonly controller: StudioController
  readonly renders: StudioSettings[]
  readonly cancelled: number[]
  readonly created: string[]
  readonly revoked: string[]
  bytesPerRender: number
  failNext: boolean
  hold: Promise<void> | null
}

function harness(frameCount = 1): Harness {
  const renders: StudioSettings[] = []
  const created: string[] = []
  const revoked: string[] = []
  const cancelled: number[] = []
  let urlSequence = 0
  const state = { bytesPerRender: 1024, failNext: false, hold: null as Promise<void> | null }
  const adapter: ProcessingAdapter = {
    createSession: () => ({}) as ProcessingSession,
    import: (): Promise<ImportedResult> =>
      Promise.resolve({
        source: {} as ImportedSource,
        metadata: { name: 'a.png', width: 2, height: 1, source: 'file', inputBytes: 3 },
        animation:
          frameCount > 1 ? { frameCount, delaysCs: Array(frameCount).fill(5), loopCount: 0 } : null,
        dispose: () => undefined,
      }),
    preview: async (
      _session: ProcessingSession,
      _source: ImportedSource,
      settings: StudioSettings,
      _context: JobContext,
      kind: PreviewKind = 'artwork',
    ): Promise<PreviewArtifact> => {
      renders.push(settings)
      const gate = state.hold
      state.hold = null
      await gate
      if (state.failNext) {
        state.failNext = false
        throw new Error('Preview rejected.')
      }
      const urls = Array.from({ length: frameCount }, () => `blob:${kind}-${++urlSequence}`)
      created.push(...urls)
      let disposed = false
      return {
        url: urls[0] ?? '',
        width: 2,
        height: 1,
        byteLength: state.bytesPerRender,
        ...(frameCount > 1 ? { frames: urls } : {}),
        dispose: () => {
          if (disposed) return
          disposed = true
          revoked.push(...urls)
        },
      }
    },
    export: (): Promise<ExportArtifact> =>
      Promise.resolve({
        kind: 'blob',
        format: 'png',
        blob: new Blob(['x']),
        byteLength: 1,
        dispose: () => undefined,
      }),
    cancel: (_session, operationId) => {
      cancelled.push(operationId)
    },
    dispose: () => undefined,
  }
  const controller = createStudioController({ adapter })
  return Object.assign(state, {
    adapter,
    controller,
    renders,
    cancelled,
    created,
    revoked,
  }) as Harness
}

function sized(cellSize: number): StudioSettings {
  return { ...DEFAULT_SETTINGS, cellSize }
}

async function renderWith(h: Harness, cellSize: number): Promise<void> {
  h.controller.updateSettings(sized(cellSize))
  await h.controller.preview()
}

function liveUrls(h: Harness): string[] {
  return h.created.filter((url) => !h.revoked.includes(url))
}

describe('controller artwork cache', () => {
  it('shows a previously rendered artwork instantly when settings return to it', async () => {
    const h = harness()
    await h.controller.loadDemo()
    await renderWith(h, 12)
    const first = h.controller.getSnapshot().preview
    await renderWith(h, 14)
    const second = h.controller.getSnapshot().preview
    expect(second).not.toBe(first)
    const rendersBefore = h.renders.length
    let notifications = 0
    h.controller.subscribe(() => {
      notifications += 1
    })

    h.controller.updateSettings(sized(12))

    const snapshot = h.controller.getSnapshot()
    expect(notifications).toBe(1)
    expect(h.renders).toHaveLength(rendersBefore)
    expect(snapshot.preview).toBe(first)
    expect(snapshot.previewRevision).toBe(snapshot.settingsRevision)
    expect(snapshot.artworkUpdating).toBe(false)
    expect(snapshot.status).toBe('ready')
    expect(h.revoked).toEqual([])

    h.controller.updateSettings(sized(14))
    expect(h.controller.getSnapshot().preview).toBe(second)
    expect(h.renders).toHaveLength(rendersBefore)
  })

  it('misses for settings never rendered and leaves the displayed artwork stale', async () => {
    const h = harness()
    await h.controller.loadDemo()
    await renderWith(h, 12)
    const shown = h.controller.getSnapshot().preview
    h.controller.updateSettings(sized(20))
    const snapshot = h.controller.getSnapshot()
    expect(snapshot.preview).toBe(shown)
    expect(snapshot.previewRevision).not.toBe(snapshot.settingsRevision)
  })

  it('cancels a running render when the change hits, and never stores its result', async () => {
    const h = harness()
    await h.controller.loadDemo()
    await renderWith(h, 12)
    const shown = h.controller.getSnapshot().preview
    h.controller.updateSettings(sized(16))
    let release: () => void = () => undefined
    h.hold = new Promise<void>((resolve) => {
      release = resolve
    })
    const pending = h.controller.preview('artwork', { quiet: true })
    expect(h.controller.getSnapshot().artworkUpdating).toBe(true)

    h.controller.updateSettings(sized(12))
    expect(h.cancelled).toHaveLength(1)
    expect(h.controller.getSnapshot().preview).toBe(shown)
    expect(h.controller.getSnapshot().artworkUpdating).toBe(false)
    expect(h.controller.getSnapshot().previewRevision).toBe(
      h.controller.getSnapshot().settingsRevision,
    )

    release()
    await pending
    expect(h.revoked).toHaveLength(1)
    h.controller.updateSettings(sized(16))
    const snapshot = h.controller.getSnapshot()
    expect(snapshot.previewRevision).not.toBe(snapshot.settingsRevision)
  })

  it('does not store a failed or cancelled render', async () => {
    const h = harness()
    await h.controller.loadDemo()
    h.controller.updateSettings(sized(18))
    h.failNext = true
    await expect(h.controller.preview()).rejects.toThrow('Preview rejected.')
    h.controller.updateSettings(sized(19))
    h.controller.updateSettings(sized(18))
    const snapshot = h.controller.getSnapshot()
    expect(snapshot.preview).toBeNull()
    expect(snapshot.previewRevision).toBeNull()
  })

  it('keeps a stale shown artwork alive while a newer render runs, even past the bounds', async () => {
    const h = harness()
    await h.controller.loadDemo()
    await renderWith(h, 12)
    const shown = h.controller.getSnapshot().preview
    for (let size = 13; size < 13 + ARTWORK_CACHE_MAX_ENTRIES + 3; size += 1) {
      h.controller.updateSettings(sized(size))
    }
    expect(h.controller.getSnapshot().preview).toBe(shown)
    expect(h.revoked).toEqual([])
  })

  it('evicts the least recently used entries past the entry bound and revokes them once', async () => {
    const h = harness()
    await h.controller.loadDemo()
    for (let step = 0; step < ARTWORK_CACHE_MAX_ENTRIES + 2; step += 1) {
      await renderWith(h, 8 + step)
    }
    expect(h.revoked).toHaveLength(2)
    expect(liveUrls(h)).toHaveLength(ARTWORK_CACHE_MAX_ENTRIES)
    const rendersBefore = h.renders.length
    h.controller.updateSettings(sized(8))
    expect(h.controller.getSnapshot().previewRevision).not.toBe(
      h.controller.getSnapshot().settingsRevision,
    )
    h.controller.updateSettings(sized(8 + ARTWORK_CACHE_MAX_ENTRIES + 1))
    expect(h.controller.getSnapshot().previewRevision).toBe(
      h.controller.getSnapshot().settingsRevision,
    )
    expect(h.renders).toHaveLength(rendersBefore)
  })

  it('bounds retained artworks by encoded bytes', async () => {
    const h = harness()
    h.bytesPerRender = 70 * 1024 * 1024
    await h.controller.loadDemo()
    await renderWith(h, 9)
    await renderWith(h, 10)
    expect(h.revoked).toHaveLength(0)
    await renderWith(h, 11)
    expect(h.revoked).toHaveLength(1)
    expect(liveUrls(h)).toHaveLength(2)
  })

  it('shows an artwork larger than the budget but releases it as soon as it is replaced', async () => {
    const h = harness()
    h.bytesPerRender = 200 * 1024 * 1024
    await h.controller.loadDemo()
    await renderWith(h, 9)
    expect(h.revoked).toEqual([])
    h.bytesPerRender = 1024
    await renderWith(h, 10)
    expect(h.revoked).toHaveLength(1)
    h.controller.updateSettings(sized(9))
    expect(h.controller.getSnapshot().previewRevision).not.toBe(
      h.controller.getSnapshot().settingsRevision,
    )
  })

  it('reuses the frame list of an animation so decoded frames stay valid', async () => {
    const h = harness(3)
    await h.controller.loadDemo()
    await renderWith(h, 12)
    const frames = h.controller.getSnapshot().preview?.frames
    expect(frames).toHaveLength(3)
    await renderWith(h, 14)
    h.controller.updateSettings(sized(12))
    expect(h.controller.getSnapshot().preview?.frames).toBe(frames)
  })

  it('keeps the cache across a cancel', async () => {
    const h = harness()
    await h.controller.loadDemo()
    await renderWith(h, 12)
    const first = h.controller.getSnapshot().preview
    await renderWith(h, 14)
    h.hold = new Promise<void>(() => undefined)
    void h.controller.preview('artwork', { quiet: true })
    h.controller.cancel()
    expect(h.controller.getSnapshot().status).toBe('cancelled')
    const rendersBefore = h.renders.length
    h.controller.updateSettings(sized(12))
    expect(h.controller.getSnapshot().preview).toBe(first)
    expect(h.renders).toHaveLength(rendersBefore)
  })

  it('does not reuse artwork across imports, and revokes every artwork it replaces', async () => {
    const h = harness()
    await h.controller.loadDemo()
    await renderWith(h, 12)
    await renderWith(h, 14)
    h.controller.updateSettings(sized(12))
    await h.controller.loadDemo()
    expect(h.revoked).toHaveLength(2)
    expect(h.controller.getSnapshot().preview).toBeNull()
    h.controller.updateSettings(sized(14))
    expect(h.controller.getSnapshot().preview).toBeNull()
    expect(h.controller.getSnapshot().previewRevision).toBeNull()
    await h.controller.preview()
    expect(h.renders.length).toBeGreaterThanOrEqual(3)
  })

  it('clears the cache on reset', async () => {
    const h = harness()
    await h.controller.loadDemo()
    await renderWith(h, 12)
    await renderWith(h, 14)
    h.controller.reset()
    expect(liveUrls(h)).toEqual([])
    expect(h.controller.getSnapshot().preview).toBeNull()
    await h.controller.loadDemo()
    h.controller.updateSettings(sized(12))
    expect(h.controller.getSnapshot().preview).toBeNull()
  })

  it('revokes every object URL it created by the end: A to B to A, eviction, import, reset, dispose', async () => {
    const h = harness(2)
    await h.controller.loadDemo()
    await renderWith(h, 12)
    await renderWith(h, 14)
    h.controller.updateSettings(sized(12))
    for (let step = 0; step < ARTWORK_CACHE_MAX_ENTRIES + 3; step += 1) {
      await renderWith(h, 16 + step)
    }
    await h.controller.preview('original')
    await h.controller.loadDemo()
    await renderWith(h, 12)
    h.controller.reset()
    await h.controller.loadDemo()
    await renderWith(h, 15)
    expect(new Set(h.created).size).toBe(h.created.length)
    h.controller.dispose()
    expect(h.revoked.slice().sort()).toEqual(h.created.slice().sort())
  })

  it('does not store a render that a settings change superseded', async () => {
    const h = harness()
    await h.controller.loadDemo()
    let release: () => void = () => undefined
    h.hold = new Promise<void>((resolve) => {
      release = resolve
    })
    h.controller.updateSettings(sized(29))
    const pending = h.controller.preview()
    h.controller.updateSettings(sized(28))
    release()
    await pending
    expect(h.revoked).toHaveLength(1)
    h.controller.updateSettings(sized(29))
    expect(h.controller.getSnapshot().preview).toBeNull()
    expect(h.controller.getSnapshot().previewRevision).toBeNull()
  })
})
