/** @vitest-environment jsdom */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import App from './App'
import { studioCopy } from './locales/studioCopy'
import { createDemoProcessingAdapter } from './processing/demoAdapter'
import { createStudioController } from './state/controller'
import type { StudioController } from './state/controller'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

let container: HTMLDivElement
let root: Root | null = null
let controller: StudioController

beforeEach(async () => {
  window.localStorage.setItem('image-to-binary-theme', 'dark')
  container = document.createElement('div')
  document.body.append(container)
  controller = createStudioController({ adapter: createDemoProcessingAdapter() })
  await controller.loadDemo()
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
  window.localStorage.removeItem('image-to-binary-theme')
})

function inspector(): HTMLElement {
  const found = container.querySelector<HTMLElement>('aside.inspector')
  if (found === null) throw new Error('inspector is missing')
  return found
}

describe('App adaptive layout hooks', () => {
  it('scrolls the settings above a separate export dock inside one labelled inspector', () => {
    expect(inspector().getAttribute('aria-label')).toBe(studioCopy.inspector.label)
    expect(container.querySelector('.inspector-toggle')).toBeNull()
    const panel = inspector().querySelector('.inspector-scroll')
    expect(panel).not.toBeNull()
    expect(inspector().firstElementChild).toBe(panel)
    const dock = inspector().querySelector('.inspector-dock')
    expect(dock?.querySelector('.export-section')).not.toBeNull()
    expect(panel?.querySelector('.export-section')).toBeNull()
    expect(inspector().lastElementChild).toBe(dock)
  })

  it('groups the settings under short headings, without explanatory notes', () => {
    const headings = [...inspector().querySelectorAll('.inspector-scroll section h2')].map(
      (heading) => heading.textContent,
    )
    const sections = studioCopy.inspector.sections
    expect(headings).toEqual([sections.style, sections.size, sections.colour])
    expect(inspector().querySelector('.field-note')).toBeNull()
    expect(inspector().textContent).not.toContain('Updates automatically')
    expect(inspector().querySelector('button')?.textContent).not.toBe('Render artwork')
  })

  it('keeps the metadata rows inside a Details disclosure that starts closed', () => {
    const details = inspector().querySelector<HTMLDetailsElement>('details.details-section')
    expect(details).not.toBeNull()
    expect(details?.open).toBe(false)
    expect(details?.querySelector('summary')?.textContent).toBe(
      studioCopy.inspector.sections.details,
    )
    const list = details?.querySelector('.metadata-list')
    expect(list?.textContent).toContain(studioCopy.metadata.filename)
    expect(list?.textContent).toContain(studioCopy.metadata.sources.demo)
    expect(list?.textContent).toMatch(/\d+ × \d+ px/)
  })

  it('drops the Details disclosure and its list once nothing is open', () => {
    act(() => controller.reset())
    expect(inspector().querySelector('details')).toBeNull()
    expect(container.querySelector('.metadata-list')).toBeNull()
  })

  it('keeps the canvas across a re-render, as a resize does', () => {
    const canvas = container.querySelector('.comparison-canvas')
    act(() => root?.render(<App controller={controller} native={null} />))
    expect(container.querySelector('.comparison-canvas')).toBe(canvas)
  })

  it('hides the canvas slot exactly while the empty state is shown', () => {
    const slot = container.querySelector<HTMLDivElement>('.canvas-slot')
    expect(slot).not.toBeNull()
    expect(slot?.hidden).toBe(container.querySelector('.empty-canvas') !== null)
    expect(slot?.querySelector('.comparison-canvas')).not.toBeNull()
  })
})
