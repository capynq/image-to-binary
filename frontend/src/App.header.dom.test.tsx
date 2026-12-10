/** @vitest-environment jsdom */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { studioCopy } from './locales/studioCopy'
import { createDemoProcessingAdapter } from './processing/demoAdapter'
import { createStudioController } from './state/controller'
import type { StudioController } from './state/controller'
import { COMPARE_PAGE_URL } from './studioLinks.constants'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

let container: HTMLDivElement
let root: Root | null = null
let controller: StudioController

function mount(): void {
  root = createRoot(container)
  act(() => root?.render(<App controller={controller} native={null} />))
}

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

function header(): HTMLElement {
  const found = container.querySelector<HTMLElement>('.app-header')
  if (found === null) throw new Error('no header')
  return found
}

function button(label: string): HTMLButtonElement {
  const found = [...container.querySelectorAll<HTMLButtonElement>('button')].find(
    (candidate) => candidate.textContent?.trim() === label,
  )
  if (found === undefined) throw new Error(`no button ${label}`)
  return found
}

function heading(): string | null | undefined {
  return container.querySelector('#canvas-heading')?.textContent
}

beforeEach(() => {
  container = document.createElement('div')
  document.body.append(container)
  controller = createStudioController({ adapter: createDemoProcessingAdapter() })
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

describe('studio header', () => {
  it('shows the brand as plain text that cannot navigate away from the open work', () => {
    mount()
    const brand = header().querySelector('.brand')
    expect(brand?.textContent).toContain(studioCopy.header.brand)
    expect(brand?.closest('a')).toBeNull()
    expect(header().querySelector('a[href="/"]')).toBeNull()
  })

  it('links the comparison page in a new tab on the web', () => {
    mount()
    const links = [...header().querySelectorAll<HTMLAnchorElement>('a')]
    expect(links).toHaveLength(1)
    const [link] = links
    expect(link?.getAttribute('href')).toBe(COMPARE_PAGE_URL)
    expect(link?.target).toBe('_blank')
    expect(link?.rel.split(' ')).toContain('noopener')
    expect(link?.textContent).toContain(studioCopy.header.compareLink)
    expect(link?.textContent).toContain(studioCopy.newTab)
    expect(link?.closest('.header-actions')).toBeNull()
  })

  it('has no comparison link inside the desktop shell', () => {
    vi.stubGlobal('isTauri', true)
    mount()
    expect(header().querySelector('a')).toBeNull()
    expect(container.querySelector(`a[href="${COMPARE_PAGE_URL}"]`)).toBeNull()
  })

  it('drops the workspace eyebrow above the heading', () => {
    mount()
    expect(container.querySelector('.eyebrow')).toBeNull()
    expect(container.textContent).not.toContain('Artifact workspace')
  })
})

describe('empty studio', () => {
  it('names the empty canvas neutrally and disables Reset while nothing is open', () => {
    mount()
    expect(heading()).toBe(studioCopy.canvas.heading.empty)
    expect(button('Reset').disabled).toBe(true)
  })

  it('names the view and enables Reset once an image is open, then returns on Reset', async () => {
    mount()
    await act(async () => {
      await controller.loadDemo()
    })
    await settle()
    expect(heading()).toBe(studioCopy.canvas.heading.original)
    expect(button('Reset').disabled).toBe(false)
    act(() => button('Reset').click())
    expect(controller.getSnapshot().metadata).toBeNull()
    expect(heading()).toBe(studioCopy.canvas.heading.empty)
    expect(button('Reset').disabled).toBe(true)
    expect(document.activeElement).toBe(button('Open image'))
  })

  it('keeps Reset available to clear an import error while nothing is open', async () => {
    mount()
    await act(async () => {
      await controller.import(new File(['not an image'], 'notes.txt')).catch(() => undefined)
    })
    await settle()
    expect(controller.getSnapshot().metadata).toBeNull()
    expect(controller.getSnapshot().status).toBe('error')
    expect(button('Reset').disabled).toBe(false)
  })

  it('offers drop wording only to fine pointers and does not repeat it in the empty canvas', () => {
    mount()
    const caption = container.querySelector('.canvas-caption')
    expect(caption?.querySelector('.pointer-fine-only')?.textContent).toBe(
      studioCopy.canvas.caption.pointer,
    )
    expect(caption?.querySelector('.pointer-coarse-only')?.textContent).toBe(
      studioCopy.canvas.caption.touch,
    )
    expect(studioCopy.canvas.caption.touch).not.toMatch(/drop/i)
    const empty = container.querySelector('.empty-canvas')?.textContent ?? ''
    expect(empty).toContain(studioCopy.canvas.emptyPrompt)
    expect(empty).not.toMatch(/drop/i)
  })
})
