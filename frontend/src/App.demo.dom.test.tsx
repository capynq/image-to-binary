/** @vitest-environment jsdom */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { DEMO_PRESET } from './demoPreset.constants'
import { animatedTestAdapter } from './processing/animatedTestAdapter'
import { DEFAULT_SETTINGS } from './processing/types'
import type { ProcessingAdapter } from './processing/types'
import { createStudioController } from './state/controller'
import type { StudioController } from './state/controller'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const DEMO_ERROR = 'The demo picture could not be loaded.'

let container: HTMLDivElement
let root: Root | null = null
let controller: StudioController
let failDemo: boolean

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

function buttonNamed(name: string): HTMLButtonElement {
  const found = [...container.querySelectorAll<HTMLButtonElement>('button')].find(
    (button) => button.textContent?.trim() === name,
  )
  if (found === undefined) throw new Error(`no button ${name}`)
  return found
}

function viewRadio(value: string): HTMLInputElement {
  const found = container.querySelector<HTMLInputElement>(`input[type="radio"][value="${value}"]`)
  if (found === null) throw new Error(`no view ${value}`)
  return found
}

function splitPosition(): string | null | undefined {
  return container.querySelector('[aria-label="Split position"]')?.getAttribute('aria-valuenow')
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

beforeEach(() => {
  failDemo = false
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }))
  container = document.createElement('div')
  document.body.append(container)
  const fake = animatedTestAdapter({ frameCount: 1 })
  const adapter: ProcessingAdapter = {
    ...fake.adapter,
    import: async (session, input, context, onStage) => {
      const isDemo = 'kind' in input && input.kind === 'demo'
      if (isDemo && failDemo) throw new Error(DEMO_ERROR)
      const result = await fake.adapter.import(session, input, context, onStage)
      return isDemo
        ? { ...result, metadata: { ...result.metadata, name: 'great-wave.png', source: 'demo' } }
        : result
    },
  }
  controller = createStudioController({ adapter })
  root = createRoot(container)
  act(() => root?.render(<App controller={controller} native={null} />))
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

describe('Load demo', () => {
  it('opens the picture in its preset: settings, split view and divider position', async () => {
    act(() => buttonNamed('Load demo').click())
    await settle()
    const snapshot = controller.getSnapshot()
    expect(snapshot.metadata?.source).toBe('demo')
    expect(snapshot.settings).toEqual(DEMO_PRESET.settings)
    expect(viewRadio(DEMO_PRESET.view).checked).toBe(true)
    expect(splitPosition()).toBe(String(DEMO_PRESET.split))
    expect(snapshot.preview).not.toBeNull()
  })

  it('returns to the default settings and the default divider when another file replaces it', async () => {
    act(() => buttonNamed('Load demo').click())
    await settle()
    openFile('mine.png')
    await settle()
    expect(controller.getSnapshot().metadata?.name).toBe('animated.gif')
    expect(controller.getSnapshot().settings).toEqual(DEFAULT_SETTINGS)
    expect(viewRadio('original').checked).toBe(true)
    act(() => viewRadio('split').click())
    await settle()
    expect(splitPosition()).toBe('50')
  })

  it('returns to the default settings on Reset while they are untouched', async () => {
    act(() => buttonNamed('Load demo').click())
    await settle()
    act(() => buttonNamed('Reset').click())
    await settle()
    expect(controller.getSnapshot().metadata).toBeNull()
    expect(controller.getSnapshot().settings).toEqual(DEFAULT_SETTINGS)
  })

  it('keeps settings the user changed through Reset and another import', async () => {
    act(() => buttonNamed('Load demo').click())
    await settle()
    const changed = { ...controller.getSnapshot().settings, cellSize: 9 }
    act(() => controller.updateSettings(changed))
    openFile('mine.png')
    await settle()
    expect(controller.getSnapshot().settings).toEqual(changed)
  })

  it('keeps the image that was open, and its look, when the demo cannot be loaded', async () => {
    openFile('mine.png')
    await settle()
    const before = controller.getSnapshot()
    failDemo = true
    act(() => buttonNamed('Load demo').click())
    await settle()
    const after = controller.getSnapshot()
    expect(after.metadata).toBe(before.metadata)
    expect(after.settings).toEqual(DEFAULT_SETTINGS)
    expect(after.error).toContain(DEMO_ERROR)
    expect(viewRadio('original').checked).toBe(true)
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(DEMO_ERROR)
  })

  it('shows the error on an empty studio without opening anything', async () => {
    failDemo = true
    act(() => buttonNamed('Load demo').click())
    await settle()
    expect(controller.getSnapshot().metadata).toBeNull()
    expect(controller.getSnapshot().settings).toEqual(DEFAULT_SETTINGS)
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(DEMO_ERROR)
  })
})
