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

  it('keeps Open image, Load demo and Reset together in the header actions', () => {
    mount()
    const actions = header().querySelector('.header-actions')
    const labels = [...(actions?.querySelectorAll('button') ?? [])].map(
      (candidate) => candidate.textContent,
    )
    expect(labels).toEqual([
      studioCopy.header.open,
      studioCopy.header.loadDemo,
      studioCopy.header.reset,
    ])
    expect(labels).toEqual(['Open image', 'Load demo', 'Reset'])
  })

  it('offers the appearance as three native radios named by their words, drawn as icons with tooltips', () => {
    mount()
    const group = header().querySelector('fieldset.theme-choice')
    expect(group?.querySelector('legend')?.textContent).toBe(studioCopy.header.themeLegend)
    const radios = [...(group?.querySelectorAll<HTMLInputElement>('input[type="radio"]') ?? [])]
    expect(radios.map((radio) => radio.value)).toEqual(['system', 'light', 'dark'])
    expect(radios.map((radio) => radio.closest('label')?.textContent)).toEqual([
      'System',
      'Light',
      'Dark',
    ])
    for (const radio of radios) {
      const label = radio.closest('label')
      expect(label?.querySelector('.visually-hidden')?.textContent).toBe(label?.textContent ?? '')
      expect(label?.querySelector('svg')?.closest('[aria-hidden="true"]')).not.toBeNull()
      expect(label?.getAttribute('title')).toBe(label?.textContent)
    }
  })
})

describe('studio chrome', () => {
  it('has no footer status bar; the status lives in the canvas toolbar', async () => {
    mount()
    expect(container.querySelector('footer')).toBeNull()
    expect(container.querySelector('.status-bar')).toBeNull()
    const chip = container.querySelector('.canvas-toolbar .status-chip')
    expect(chip?.getAttribute('aria-hidden')).toBe('true')
    expect(chip?.textContent).toBe(studioCopy.status.idle)
    await act(async () => {
      await controller.loadDemo()
    })
    await settle()
    expect(container.querySelector('.canvas-toolbar .status-chip')?.textContent).toBe(
      studioCopy.status.ready,
    )
    expect(container.querySelector('.canvas-toolbar [role="status"]')?.className).toBe(
      'visually-hidden',
    )
  })

  it('says images stay on this device only in the empty canvas', async () => {
    mount()
    expect(container.querySelector('.empty-canvas')?.textContent).toContain(
      studioCopy.canvas.localNote,
    )
    await act(async () => {
      await controller.loadDemo()
    })
    await settle()
    expect(container.textContent).not.toContain(studioCopy.canvas.localNote)
  })
})

describe('empty studio', () => {
  it('names the empty canvas neutrally and disables Reset while nothing is open', () => {
    mount()
    expect(heading()).toBe(studioCopy.canvas.emptyHeading)
    expect(container.querySelector('#canvas-heading')?.hasAttribute('title')).toBe(false)
    expect(button('Reset').disabled).toBe(true)
  })

  it('names the open file and enables Reset once an image is open, then returns on Reset', async () => {
    mount()
    await act(async () => {
      await controller.loadDemo()
    })
    await settle()
    const name = controller.getSnapshot().metadata?.name ?? ''
    expect(name).not.toBe('')
    expect(heading()).toBe(name)
    expect(container.querySelector('#canvas-heading')?.getAttribute('title')).toBe(name)
    expect(button('Reset').disabled).toBe(false)
    act(() => button('Reset').click())
    expect(controller.getSnapshot().metadata).toBeNull()
    expect(heading()).toBe(studioCopy.canvas.emptyHeading)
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
    const chip = container.querySelector<HTMLElement>('.canvas-toolbar .status-chip')
    expect(chip?.dataset.state).toBe('attention')
    expect(chip?.textContent).toBe(studioCopy.status.error)
  })

  it('describes the file input without a visible caption and invites a drop on fine pointers only', () => {
    mount()
    expect(container.querySelector('.canvas-caption')).toBeNull()
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')
    const hint = document.getElementById(input?.getAttribute('aria-describedby') ?? '')
    expect(hint?.textContent).toBe(studioCopy.canvas.fileHint)
    expect(hint?.classList).toContain('visually-hidden')
    const prompt = (pointer: 'fine' | 'coarse') =>
      container.querySelector(`.empty-canvas .pointer-${pointer}-only`)?.textContent ?? ''
    expect(prompt('fine')).toBe(studioCopy.canvas.emptyPromptPointer)
    expect(prompt('fine')).toMatch(/^Drop /)
    expect(prompt('coarse')).toBe(studioCopy.canvas.emptyPrompt)
    expect(prompt('coarse')).not.toMatch(/drop/i)
  })

  it('shows the release overlay only while a file is dragged over the window', () => {
    mount()
    const shell = container.querySelector<HTMLElement>('.app-shell')
    expect(container.querySelector('.drop-overlay')).toBeNull()
    const dragged = (type: string) => {
      const event = new Event(type, { bubbles: true, cancelable: true })
      Object.defineProperty(event, 'dataTransfer', { value: { types: ['Files'], files: [] } })
      return event
    }
    act(() => {
      shell?.dispatchEvent(dragged('dragenter'))
    })
    expect(shell?.classList).toContain('is-dragging')
    expect(container.querySelector('.drop-overlay')?.textContent).toBe(studioCopy.canvas.release)
    act(() => {
      shell?.dispatchEvent(dragged('dragleave'))
    })
    expect(shell?.classList).not.toContain('is-dragging')
    expect(container.querySelector('.drop-overlay')).toBeNull()
  })
})
