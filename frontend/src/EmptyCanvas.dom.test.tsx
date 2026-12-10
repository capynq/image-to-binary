/** @vitest-environment jsdom */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EmptyCanvas } from './EmptyCanvas'
import type { EmptyCanvasProps } from './EmptyCanvas'
import { fillTemplate } from './compare/template'
import { studioCopy } from './locales/studioCopy'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

let container: HTMLDivElement
let root: Root | null = null

beforeEach(() => {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  if (root !== null) {
    const mounted = root
    root = null
    act(() => mounted.unmount())
  }
  container.remove()
})

function show(overrides: Partial<EmptyCanvasProps> = {}): EmptyCanvasProps {
  const props: EmptyCanvasProps = {
    hasSource: true,
    isBusy: false,
    isOriginal: false,
    viewName: studioCopy.canvas.viewNames.artwork,
    renderEnabled: true,
    rendering: false,
    onOpen: vi.fn(),
    onLoadDemo: vi.fn(),
    onShowOriginal: vi.fn(),
    onRender: vi.fn(),
    ...overrides,
  }
  const target = root ?? createRoot(container)
  act(() => target.render(<EmptyCanvas {...props} />))
  return props
}

function prompt(): string {
  return container.querySelector('.empty-canvas > p')?.textContent ?? ''
}

function buttons(): HTMLButtonElement[] {
  return [...container.querySelectorAll<HTMLButtonElement>('button')]
}

function button(label: string): HTMLButtonElement {
  const found = buttons().find((candidate) => candidate.textContent === label)
  if (found === undefined) throw new Error(`no button ${label}`)
  return found
}

describe('empty canvas before an image is open', () => {
  it('offers Open image and Load demo with the local-processing note', () => {
    const props = show({ hasSource: false })
    expect(buttons().map((candidate) => candidate.textContent)).toEqual([
      studioCopy.header.open,
      studioCopy.header.loadDemo,
    ])
    act(() => button(studioCopy.header.open).click())
    act(() => button(studioCopy.header.loadDemo).click())
    expect(props.onOpen).toHaveBeenCalledTimes(1)
    expect(props.onLoadDemo).toHaveBeenCalledTimes(1)
    expect(container.querySelector('.empty-note')?.textContent).toBe(studioCopy.canvas.localNote)
  })
})

describe('empty canvas with an image open', () => {
  it('names the view it is preparing while work runs, with no action', () => {
    show({ isBusy: true, viewName: studioCopy.canvas.viewNames.split })
    expect(prompt()).toBe(
      fillTemplate(studioCopy.canvas.preparing, { view: studioCopy.canvas.viewNames.split }),
    )
    expect(buttons()).toEqual([])
    expect(container.querySelector('.empty-note')).toBeNull()
  })

  it('says the artwork is rendering while one is queued or runs', () => {
    show({ rendering: true })
    expect(prompt()).toBe(studioCopy.canvas.renderingArtwork)
  })

  it('says the view has not been rendered yet and offers Render artwork', () => {
    const props = show()
    expect(prompt()).toBe(
      fillTemplate(studioCopy.canvas.notRendered, { view: studioCopy.canvas.viewNames.artwork }),
    )
    const render = button(studioCopy.canvas.render)
    expect(render.disabled).toBe(false)
    act(() => render.click())
    expect(props.onRender).toHaveBeenCalledTimes(1)
  })

  it('keeps Render artwork disabled while the render gate is closed', () => {
    const props = show({ renderEnabled: false })
    const render = button(studioCopy.canvas.render)
    expect(render.disabled).toBe(true)
    act(() => render.click())
    expect(props.onRender).not.toHaveBeenCalled()
  })

  it('offers Show original instead of Render artwork on the original view', () => {
    const props = show({ isOriginal: true, viewName: studioCopy.canvas.viewNames.original })
    expect(prompt()).toBe(
      fillTemplate(studioCopy.canvas.notRendered, { view: studioCopy.canvas.viewNames.original }),
    )
    expect(buttons().map((candidate) => candidate.textContent)).toEqual([
      studioCopy.canvas.showOriginal,
    ])
    act(() => button(studioCopy.canvas.showOriginal).click())
    expect(props.onShowOriginal).toHaveBeenCalledTimes(1)
    expect(props.onRender).not.toHaveBeenCalled()
  })
})
