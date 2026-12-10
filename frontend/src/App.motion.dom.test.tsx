/** @vitest-environment jsdom */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { studioCopy } from './locales/studioCopy'
import { animatedTestAdapter } from './processing/animatedTestAdapter'
import type { AnimatedTestAdapter } from './processing/animatedTestAdapter'
import type { MenuAction, MenuState, NativeMenu } from './processing/nativeMenu'
import { createStudioController } from './state/controller'
import type { StudioController } from './state/controller'
import { COMPARE_PAGE_URL } from './studioLinks.constants'
import { AUTO_RENDER_DELAY_MS } from './useAutoRender'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

class FakeMenu implements NativeMenu {
  private handler: ((action: MenuAction) => void) | null = null

  setState(_state: MenuState): Promise<void> {
    return Promise.resolve()
  }

  listen(handler: (action: MenuAction) => void): Promise<() => void> {
    this.handler = handler
    return Promise.resolve(() => {
      this.handler = null
    })
  }

  emit(action: MenuAction): void {
    act(() => this.handler?.(action))
  }
}

let container: HTMLDivElement
let root: Root | null = null
let fake: AnimatedTestAdapter
let controller: StudioController
let menu: FakeMenu

async function settle(milliseconds = 0): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, milliseconds))
  })
}

async function mount(frameCount: number): Promise<void> {
  fake = animatedTestAdapter({ frameCount })
  controller = createStudioController({ adapter: fake.adapter })
  root = createRoot(container)
  act(() => root?.render(<App controller={controller} native={null} menu={menu} />))
  await act(async () => {
    await controller.import({ kind: 'demo' })
  })
  await settle()
  menu.emit('artwork')
  await settle()
}

function inspector(): HTMLElement {
  const found = container.querySelector<HTMLElement>('.inspector')
  if (found === null) throw new Error('no inspector')
  return found
}

function slider(name: string): HTMLInputElement | null {
  return inspector().querySelector<HTMLInputElement>(`input[name="${name}"]`)
}

function slide(name: string, value: number): void {
  const input = slider(name)
  if (input === null) throw new Error(`no slider ${name}`)
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  act(() => {
    setter?.call(input, String(value))
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

function modeRadio(value: string): HTMLInputElement {
  const found = inspector().querySelector<HTMLInputElement>(`input[type="radio"][value="${value}"]`)
  if (found === null) throw new Error(`no mode ${value}`)
  return found
}

beforeEach(() => {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('reduce'),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }))
  container = document.createElement('div')
  document.body.append(container)
  menu = new FakeMenu()
})

afterEach(() => {
  if (root !== null) {
    const mounted = root
    root = null
    act(() => mounted.unmount())
  }
  container.remove()
  vi.unstubAllGlobals()
})

describe('App motion controls', () => {
  it('shows the motion group with the default steadiness for an animated source', async () => {
    await mount(4)
    const group = inspector().querySelector('section.motion-section')
    const headingId = group?.getAttribute('aria-labelledby') ?? ''
    expect(document.getElementById(headingId)?.textContent).toBe(studioCopy.motion.legend)
    expect(group?.contains(slider('steadiness') ?? null)).toBe(true)
    expect(slider('steadiness')?.value).toBe('12')
    expect(slider('smoothing')?.value).toBe('0')
    expect(slider('smoothing')?.getAttribute('aria-valuetext')).toBe('0%')
    expect(fake.artworkSettings.at(-1)).toMatchObject({ steadiness: 12, smoothing: 0 })
  })

  it('links the comparison page in a new tab under the motion controls on the web', async () => {
    await mount(4)
    const link = inspector().querySelector<HTMLAnchorElement>('.motion-section .section-heading a')
    expect(link?.getAttribute('href')).toBe(COMPARE_PAGE_URL)
    expect(link?.target).toBe('_blank')
    expect(link?.rel).toContain('noopener')
    expect(link?.textContent).toContain(studioCopy.motion.compareLink)
    expect(link?.textContent).toContain(studioCopy.newTab)
  })

  it('offers no comparison link inside the desktop shell', async () => {
    vi.stubGlobal('isTauri', true)
    await mount(4)
    expect(inspector().querySelector('.motion-section')).not.toBeNull()
    expect(inspector().querySelector('.motion-section a')).toBeNull()
  })

  it('hides the motion group for a still', async () => {
    await mount(1)
    expect(inspector().querySelector('.motion-section')).toBeNull()
    expect(slider('steadiness')).toBeNull()
    expect(slider('smoothing')).toBeNull()
    expect(slider('contrast')).not.toBeNull()
  })

  it('bumps the settings revision on a steadiness change and auto-renders with it', async () => {
    await mount(4)
    const revision = controller.getSnapshot().settingsRevision
    const renders = fake.artworkSettings.length
    slide('steadiness', 30)
    expect(controller.getSnapshot().settings.steadiness).toBe(30)
    expect(controller.getSnapshot().settingsRevision).toBe(revision + 1)
    expect(slider('steadiness')?.getAttribute('aria-valuetext')).toBe('30')
    await settle(AUTO_RENDER_DELAY_MS + 50)
    expect(fake.artworkSettings).toHaveLength(renders + 1)
    expect(fake.artworkSettings.at(-1)).toMatchObject({ steadiness: 30, smoothing: 0 })
  })

  it('auto-renders a smoothing change and exports from the same settings snapshot', async () => {
    await mount(4)
    const revision = controller.getSnapshot().settingsRevision
    slide('smoothing', 45)
    expect(controller.getSnapshot().settings.smoothing).toBe(45)
    expect(controller.getSnapshot().settingsRevision).toBe(revision + 1)
    expect(slider('smoothing')?.getAttribute('aria-valuetext')).toBe('45%')
    await settle(AUTO_RENDER_DELAY_MS + 50)
    expect(fake.artworkSettings.at(-1)).toMatchObject({ steadiness: 12, smoothing: 45 })
    menu.emit('export')
    await settle()
    expect(fake.exportSettings.at(-1)).toEqual(fake.artworkSettings.at(-1))
  })

  it('offers contour in the mode choice and renders it after the change', async () => {
    await mount(4)
    act(() => modeRadio('contour').click())
    expect(controller.getSnapshot().settings.mode).toBe('contour')
    expect(modeRadio('contour').checked).toBe(true)
    expect(modeRadio('contour').closest('label')?.textContent).toContain(
      studioCopy.renderMode.labels.contour,
    )
    expect(slider('threshold')).toBeNull()
    await settle(AUTO_RENDER_DELAY_MS + 50)
    expect(fake.artworkSettings.at(-1)).toMatchObject({ mode: 'contour', steadiness: 12 })
  })
})
