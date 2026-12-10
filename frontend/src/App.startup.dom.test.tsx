/** @vitest-environment jsdom */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { animatedTestAdapter } from './processing/animatedTestAdapter'
import type { AnimatedTestAdapter } from './processing/animatedTestAdapter'
import { DEFAULT_SETTINGS } from './processing/types'
import type { ImportInput, ProcessingAdapter } from './processing/types'
import { createStudioController } from './state/controller'
import type { StudioController } from './state/controller'
import type { StartupSource } from './startupSource'
import { STARTUP_PREVIEW_FADE_MS } from './StartupPreview.constants'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const STARTUP: StartupSource = {
  url: '/demo/startup.gif',
  name: 'startup.gif',
  type: 'image/gif',
  width: 400,
  height: 300,
  settings: { ...DEFAULT_SETTINGS, cellSize: 5, colorMode: 'source' },
  view: 'split',
  split: 40,
}

let container: HTMLDivElement
let root: Root | null = null
let fake: AnimatedTestAdapter
let controller: StudioController
let imports: ImportInput[]
let fetchMock: ReturnType<typeof vi.fn>
let reducedMotion: boolean
let failImports: boolean
let holdArtwork: Promise<void> | null
let holdOriginal: Promise<void> | null
let failArtwork: boolean

async function settle(milliseconds = 0): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, milliseconds))
  })
}

function mount(startup: StartupSource | null = STARTUP): void {
  root = createRoot(container)
  act(() => root?.render(<App controller={controller} native={null} startup={startup} />))
}

function viewRadio(label: string): HTMLInputElement {
  const found = [...container.querySelectorAll<HTMLLabelElement>('.view-toggle label')].find(
    (candidate) => candidate.textContent?.trim() === label,
  )
  const input = found?.querySelector<HTMLInputElement>('input')
  if (input === null || input === undefined) throw new Error(`no view option ${label}`)
  return input
}

function openFile(name: string): void {
  const input = container.querySelector<HTMLInputElement>('input[type="file"]')
  if (input === null) throw new Error('no file input')
  Object.defineProperty(input, 'files', {
    configurable: true,
    value: [new File([new Uint8Array([71])], name)],
  })
  act(() => input.dispatchEvent(new Event('change', { bubbles: true })))
}

function buttonNamed(name: string): HTMLButtonElement | undefined {
  return [...container.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent?.trim() === name,
  )
}

beforeEach(() => {
  reducedMotion = false
  failImports = false
  holdArtwork = null
  holdOriginal = null
  failArtwork = false
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('reduce') && reducedMotion,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }))
  fetchMock = vi.fn(() => Promise.resolve(new Response(new Uint8Array([71, 73, 70]))))
  vi.stubGlobal('fetch', fetchMock)
  container = document.createElement('div')
  document.body.append(container)
  fake = animatedTestAdapter({ frameCount: 4 })
  imports = []
  const adapter: ProcessingAdapter = {
    ...fake.adapter,
    import: (session, input, context, onStage) => {
      imports.push(input)
      if (failImports) return Promise.reject(new Error('The image could not be decoded.'))
      return fake.adapter.import(session, input, context, onStage)
    },
    preview: async (session, source, settings, context, kind, progress, options) => {
      if (kind === 'artwork' && holdArtwork !== null) await holdArtwork
      if (kind === 'original' && holdOriginal !== null) await holdOriginal
      if (kind === 'artwork' && failArtwork) throw new Error('The artwork could not be rendered.')
      return fake.adapter.preview(session, source, settings, context, kind, progress, options)
    },
  }
  controller = createStudioController({ adapter })
})

afterEach(() => {
  if (root !== null) {
    const mounted = root
    root = null
    act(() => mounted.unmount())
  }
  controller.dispose()
  container.remove()
  vi.unstubAllGlobals()
})

describe('startup source', () => {
  it('stays empty without a startup source', async () => {
    mount(null)
    await settle()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(controller.getSnapshot().metadata).toBeNull()
    expect(controller.getSnapshot().settings).toEqual(DEFAULT_SETTINGS)
  })

  it('imports the fetched file through the file path, in split view with its preset', async () => {
    mount()
    await settle()
    expect(fetchMock).toHaveBeenCalledWith('/demo/startup.gif', expect.anything())
    expect(imports).toHaveLength(1)
    const [input] = imports
    expect(input).toBeInstanceOf(File)
    expect((input as File).name).toBe('startup.gif')
    expect(controller.getSnapshot().settings).toEqual(STARTUP.settings)
    expect(viewRadio('Split').checked).toBe(true)
    expect(fake.previews.map((preview) => preview.kind)).toEqual(['original', 'artwork'])
    expect(
      container.querySelector('[aria-label="Split position"]')?.getAttribute('aria-valuenow'),
    ).toBe('40')
  })

  it('plays the startup animation once its frames are shown', async () => {
    mount()
    await settle()
    expect(buttonNamed('Pause')).toBeDefined()
  })

  it('stays paused on the first frame under reduced motion', async () => {
    reducedMotion = true
    mount()
    await settle()
    expect(buttonNamed('Play')).toBeDefined()
    expect(
      container.querySelector('input[aria-label="Frame"]')?.getAttribute('aria-valuetext'),
    ).toBe('Frame 1 of 4')
  })

  it('falls back to the empty studio when the fetch fails', async () => {
    fetchMock.mockImplementation(() => Promise.reject(new TypeError('offline')))
    mount()
    await settle()
    expect(imports).toHaveLength(0)
    expect(controller.getSnapshot().status).toBe('idle')
    expect(controller.getSnapshot().settings).toEqual(DEFAULT_SETTINGS)
    expect(container.querySelector('[role="alert"]')).toBeNull()
  })

  it('falls back to the empty studio when the server answers with an error', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(new Response('', { status: 404 })))
    mount()
    await settle()
    expect(imports).toHaveLength(0)
    expect(controller.getSnapshot().metadata).toBeNull()
  })

  it('leaves a source the user opened before the bytes arrived in place', async () => {
    let release: (response: Response) => void = () => undefined
    fetchMock.mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          release = resolve
        }),
    )
    mount()
    openFile('mine.gif')
    await settle()
    release(new Response(new Uint8Array([71])))
    await settle()
    expect(imports).toHaveLength(1)
    expect((imports[0] as File).name).toBe('mine.gif')
    expect(controller.getSnapshot().settings).toEqual(DEFAULT_SETTINGS)
  })

  it('returns to the default settings and split when the user opens another source', async () => {
    mount()
    await settle()
    openFile('other.gif')
    await settle()
    expect(controller.getSnapshot().settings).toEqual(DEFAULT_SETTINGS)
    act(() => viewRadio('Split').click())
    await settle()
    expect(
      container.querySelector('[aria-label="Split position"]')?.getAttribute('aria-valuenow'),
    ).toBe('50')
  })

  it('keeps settings the user changed when another source replaces the startup one', async () => {
    mount()
    await settle()
    const changed = { ...controller.getSnapshot().settings, cellSize: 9 }
    act(() => controller.updateSettings(changed))
    openFile('other.gif')
    await settle()
    expect(controller.getSnapshot().settings).toEqual(changed)
  })

  it('keeps the preset and the split when the user import that would replace it fails', async () => {
    mount()
    await settle()
    failImports = true
    act(() => buttonNamed('Load demo')?.click())
    await settle()
    expect(controller.getSnapshot().settings).toEqual(STARTUP.settings)
    act(() => viewRadio('Split').click())
    await settle()
    expect(
      container.querySelector('[aria-label="Split position"]')?.getAttribute('aria-valuenow'),
    ).toBe('40')
  })

  it('falls back to the empty studio when the startup file cannot be imported', async () => {
    failImports = true
    mount()
    await settle()
    expect(controller.getSnapshot().status).toBe('idle')
    expect(controller.getSnapshot().settings).toEqual(DEFAULT_SETTINGS)
    expect(container.querySelector('[role="alert"]')).toBeNull()
  })

  it('returns to the default settings on reset', async () => {
    mount()
    await settle()
    act(() => buttonNamed('Reset')?.click())
    await settle()
    expect(controller.getSnapshot().metadata).toBeNull()
    expect(controller.getSnapshot().settings).toEqual(DEFAULT_SETTINGS)
  })
})

function placeholder(): HTMLElement | null {
  return container.querySelector<HTMLElement>('.startup-preview')
}

function deferred(): { readonly promise: Promise<void>; readonly release: () => void } {
  let release: () => void = () => undefined
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  return { promise, release }
}

function holdFetch(): (response: Response) => void {
  let release: (response: Response) => void = () => undefined
  fetchMock.mockImplementation(
    () =>
      new Promise<Response>((resolve) => {
        release = resolve
      }),
  )
  return (response) => release(response)
}

describe('startup placeholder', () => {
  it('plays the startup image natively with a loading cue before the bytes arrive', () => {
    holdFetch()
    mount()
    const image = placeholder()?.querySelector('img')
    expect(image?.getAttribute('src')).toBe('/demo/startup.gif')
    expect(placeholder()?.querySelector('[role="progressbar"]')).not.toBeNull()
    expect(container.querySelector('.empty-canvas')).toBeNull()
    expect(container.querySelector('.busy-row')).toBeNull()
    expect(buttonNamed('Open image')?.disabled).toBe(false)
  })

  it('keeps the toolbar status chip busy for as long as the placeholder renders', async () => {
    const artwork = deferred()
    holdArtwork = artwork.promise
    mount()
    await settle()
    const chip = () => container.querySelector<HTMLElement>('.status-chip')
    expect(chip()?.dataset.state).toBe('busy')
    expect(chip()?.textContent).toBe('Rendering preview')
    artwork.release()
    await settle()
    await settle(STARTUP_PREVIEW_FADE_MS)
    expect(placeholder()).toBeNull()
    expect(chip()?.dataset.state).toBe('ready')
    expect(chip()?.textContent).toBe('Preview ready')
  })

  it('stays up, without the busy row or a render button, until the artwork is ready', async () => {
    const artwork = deferred()
    holdArtwork = artwork.promise
    mount()
    await settle()
    expect(controller.getSnapshot().original).not.toBeNull()
    expect(controller.getSnapshot().artworkUpdating).toBe(true)
    expect(placeholder()?.classList.contains('is-leaving')).toBe(false)
    expect(container.querySelector('.empty-canvas')).toBeNull()
    expect(container.querySelector('.busy-row')).toBeNull()
    const frameButtons = [...container.querySelectorAll('.artifact-frame button')]
    expect(frameButtons.map((button) => button.textContent?.trim())).not.toContain('Render artwork')
    artwork.release()
    await settle()
    expect(placeholder()?.classList.contains('is-leaving')).toBe(true)
    expect(buttonNamed('Pause')).toBeDefined()
    await settle(STARTUP_PREVIEW_FADE_MS)
    expect(placeholder()).toBeNull()
  })

  it('hides the busy row while the original preview renders under it', async () => {
    holdOriginal = deferred().promise
    mount()
    await settle()
    expect(controller.getSnapshot().status).toBe('processing')
    expect(placeholder()).not.toBeNull()
    expect(container.querySelector('.busy-row')).toBeNull()
  })

  it('goes when the startup artwork fails to render', async () => {
    failArtwork = true
    mount()
    await settle()
    expect(controller.getSnapshot().status).toBe('error')
    expect(placeholder()).toBeNull()
  })

  it('never comes back once the view was shown', async () => {
    mount()
    await settle()
    await settle(STARTUP_PREVIEW_FADE_MS)
    expect(placeholder()).toBeNull()
    act(() => controller.updateSettings({ ...controller.getSnapshot().settings, cellSize: 9 }))
    await settle(STARTUP_PREVIEW_FADE_MS)
    expect(placeholder()).toBeNull()
  })

  it('goes at once when the user loads the demo mid-render', async () => {
    holdArtwork = deferred().promise
    mount()
    await settle()
    expect(placeholder()).not.toBeNull()
    act(() => buttonNamed('Load demo')?.click())
    expect(placeholder()).toBeNull()
    await settle()
    expect(placeholder()).toBeNull()
  })

  it('goes at once when the user loads the demo before the bytes arrive', async () => {
    const release = holdFetch()
    mount()
    act(() => buttonNamed('Load demo')?.click())
    expect(placeholder()).toBeNull()
    release(new Response(new Uint8Array([71])))
    await settle()
    expect(placeholder()).toBeNull()
  })

  it('goes when Escape cancels the startup render', async () => {
    holdArtwork = deferred().promise
    mount()
    await settle()
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    await settle()
    expect(placeholder()).toBeNull()
  })

  it('falls back to the empty canvas when the fetch fails', async () => {
    fetchMock.mockImplementation(() => Promise.resolve(new Response('', { status: 404 })))
    mount()
    await settle()
    expect(placeholder()).toBeNull()
    expect(container.querySelector('.empty-canvas')).not.toBeNull()
  })

  it('falls back to the empty canvas when the startup import fails', async () => {
    failImports = true
    mount()
    await settle()
    expect(placeholder()).toBeNull()
    expect(container.querySelector('.empty-canvas')).not.toBeNull()
  })

  it('is never shown without a startup source', () => {
    mount(null)
    expect(placeholder()).toBeNull()
    expect(container.querySelector('.empty-canvas')).not.toBeNull()
  })
})
