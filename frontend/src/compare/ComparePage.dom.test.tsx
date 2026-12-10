/** @vitest-environment jsdom */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ComparePage from './ComparePage'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

function variant(id: string, bytes: number, meanChange: number) {
  return {
    id,
    label: `${id} label`,
    file: `${id}.gif`,
    heatmap: `${id}-changes.gif`,
    bytes,
    width: 300,
    height: 200,
    frames: 3,
    meanChange,
    perFrameChange: [0, meanChange, meanChange],
  }
}

const manifest = {
  samples: [
    {
      id: 'race-horse',
      file: 'race-horse.gif',
      width: 300,
      height: 200,
      frames: 3,
      bytes: 5000,
      variants: [
        variant('before', 400_000, 0.4),
        variant('steady', 100_000, 0.05),
        variant('smooth', 90_000, 0.04),
      ],
    },
    {
      id: 'earth-spin',
      file: 'earth-spin.gif',
      width: 320,
      height: 320,
      frames: 3,
      bytes: 5000,
      variants: [variant('before', 700_000, 0.48)],
    },
  ],
}

let container: HTMLDivElement
let root: Root | null = null

function respond(body: unknown, status = 200): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(body), { status })),
  )
}

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

async function renderPage(): Promise<void> {
  root = createRoot(container)
  await act(async () => {
    root?.render(<ComparePage />)
  })
  await settle()
  await settle()
}

function image(alt: string): HTMLImageElement | null {
  return container.querySelector(`img[alt="${alt}"]`)
}

function radio(name: string): HTMLInputElement | null {
  const label = [...container.querySelectorAll('label')].find(
    (entry) => entry.querySelector('.cmp-technique-name, .cmp-sample-name')?.textContent === name,
  )
  return label?.querySelector('input') ?? null
}

beforeEach(() => {
  container = document.createElement('div')
  document.body.append(container)
})

afterEach(() => {
  act(() => root?.unmount())
  root = null
  container.remove()
  vi.unstubAllGlobals()
})

describe('ComparePage without frame decoding', () => {
  it('shows plain images, explains the fallback and hides the scrubber', async () => {
    respond(manifest)
    await renderPage()
    expect(image('Before version of Race horse')?.getAttribute('src')).toBe(
      '/compare/race-horse/before.gif',
    )
    expect(image('Steady version of Race horse')?.getAttribute('src')).toBe(
      '/compare/race-horse/steady.gif',
    )
    expect(image('Original Race horse animation')?.getAttribute('src')).toBe(
      '/compare/sources/race-horse.gif',
    )
    expect(container.querySelector('input[type="range"]')).toBeNull()
    expect(container.textContent).toContain("can't decode GIF frames here")
  })

  it('offers only the techniques in the manifest and reports their gains', async () => {
    respond(manifest)
    await renderPage()
    expect(radio('Steady')?.checked).toBe(true)
    expect(radio('Steady + smoothing')).not.toBeNull()
    expect(radio('Contour')).toBeNull()
    const readings = container.querySelector('.cmp-readings')?.textContent ?? ''
    expect(readings).toContain('8.0× calmer')
    expect(readings).toContain('75% smaller')
    expect(readings).toContain('400 KB before, 100 KB with Steady')
  })

  it('swaps both artworks to their heatmaps and switches technique', async () => {
    respond(manifest)
    await renderPage()
    const toggle = container.querySelector<HTMLInputElement>('input[role="switch"]')
    await act(async () => toggle?.click())
    expect(image('Changed pixels in the Before version of Race horse')?.getAttribute('src')).toBe(
      '/compare/race-horse/before-changes.gif',
    )
    expect(image('Changed pixels in the Steady version of Race horse')?.getAttribute('src')).toBe(
      '/compare/race-horse/steady-changes.gif',
    )
    await act(async () => radio('Steady + smoothing')?.click())
    expect(
      image('Changed pixels in the Steady + smoothing version of Race horse')?.getAttribute('src'),
    ).toBe('/compare/race-horse/smooth-changes.gif')
  })

  it('works when a sample has only the baseline', async () => {
    respond(manifest)
    await renderPage()
    await act(async () => radio('Spinning Earth')?.click())
    expect(image('Before version of Spinning Earth')).not.toBeNull()
    expect(container.textContent).toContain("Only the previous engine's version exists")
    expect(container.textContent).toContain('Not generated for this clip.')
    expect(container.querySelector('.cmp-reading')).toBeNull()
    expect(container.querySelectorAll('.cmp-spark-line')).toHaveLength(1)
  })

  it('reports a manifest that cannot be loaded', async () => {
    respond({ error: true }, 500)
    await renderPage()
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('could not be loaded')
  })
})
