/** @vitest-environment jsdom */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ComparePage from './ComparePage'
import { copy } from './copy'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

function variant(id: string, bytes: number, meanChange: number, width = 300, height = 200) {
  return {
    id,
    label: `${id} label`,
    file: `${id}.gif`,
    heatmap: `${id}-changes.gif`,
    bytes,
    width,
    height,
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
        variant('encoding', 300_000, 0.3),
        variant('before', 400_000, 0.4),
        variant('steady', 100_000, 0.05),
        variant('smooth', 90_000, 0.04),
      ],
    },
    {
      id: 'candle-flame',
      file: 'candle-flame.gif',
      width: 360,
      height: 213,
      frames: 3,
      bytes: 5000,
      variants: [
        variant('before', 1_488_407, 0.3388, 360, 210),
        variant('steady', 149_132, 0.0172, 360, 210),
        variant('contour', 113_437, 0.005, 576, 360),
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

function deferManifest(): (body: unknown) => void {
  let release: (response: Response) => void = () => undefined
  vi.stubGlobal(
    'fetch',
    vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          release = resolve
        }),
    ),
  )
  return (body) => release(new Response(JSON.stringify(body), { status: 200 }))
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
    const names = [...container.querySelectorAll('.cmp-technique-name')].map(
      (entry) => entry.textContent,
    )
    expect(names).toEqual(['New encoding', 'Steady', 'Steady + smoothing'])
    expect(radio('Steady')?.checked).toBe(true)
    expect(radio('Contour')).toBeNull()
    const readings = container.querySelector('.cmp-readings')?.textContent ?? ''
    expect(readings).toContain('8.0× calmer')
    expect(readings).toContain('75% smaller')
    expect(readings).toContain('400 KB before, 100 KB with Steady')
  })

  it('names the baseline in each technique chip it scores against', async () => {
    respond(manifest)
    await renderPage()
    const summaries = [...container.querySelectorAll('.cmp-technique-summary')].map(
      (entry) => entry.textContent,
    )
    expect(summaries).toHaveLength(3)
    for (const summary of summaries) expect(summary).toMatch(/^vs Before: /)
    expect(radio('Steady')?.closest('label')?.textContent).toContain(
      'vs Before: 8.0× calmer · 75% smaller',
    )
  })

  it('names the heatmap switch and the hero instruction in plain words', async () => {
    respond(manifest)
    await renderPage()
    const toggle = container.querySelector<HTMLInputElement>('input[role="switch"]')
    expect(toggle?.closest('label')?.textContent).toBe(copy.flicker.label)
    expect(copy.flicker.label).toBe('Highlight changing pixels')
    expect(container.querySelector('.cmp-follow')?.textContent).toBe(
      'Pick a clip, then choose a step to see what it changes.',
    )
  })

  it("adds each step's own gain over the new encoding", async () => {
    respond(manifest)
    await renderPage()
    const steps = () =>
      [...container.querySelectorAll('.cmp-reading-step')].map((entry) => entry.textContent)
    expect(steps()).toEqual([
      '6.0× calmer than New encoding alone',
      '67% smaller than New encoding alone',
    ])
    await act(async () => radio('Steady + smoothing')?.click())
    expect(steps()).toEqual([
      '7.5× calmer than New encoding alone',
      '70% smaller than New encoding alone',
    ])
    await act(async () => radio('New encoding')?.click())
    expect(steps()).toEqual([])
    const readings = container.querySelector('.cmp-readings')?.textContent ?? ''
    expect(readings).toContain('1.3× calmer')
    expect(readings).toContain('25% smaller')
  })

  it('shows contour on its own terms, never scored against Before', async () => {
    respond(manifest)
    await renderPage()
    await act(async () => radio('Candle flame')?.click())
    const contourChip = radio('Contour')?.closest('label')?.textContent ?? ''
    expect(contourChip).toContain('113 KB · 0.5% changing')
    expect(contourChip).not.toMatch(/calmer|smaller|vs Before/)
    await act(async () => radio('Contour')?.click())
    const metrics = container.querySelector('.cmp-metrics')?.textContent ?? ''
    expect(metrics).not.toMatch(/calmer|busier|smaller|larger/)
    expect(container.querySelector('.cmp-metrics-note')?.textContent).toBe(
      "Contour is a different style, drawn at 576\u00a0×\u00a0360 instead of 360\u00a0×\u00a0210, so it isn't scored against Before.",
    )
    const values = [...container.querySelectorAll('.cmp-reading-value')].map(
      (entry) => entry.textContent,
    )
    expect(values).toEqual(['0.5%', '113 KB'])
    expect(image('Contour version of Candle flame')?.getAttribute('width')).toBe('576')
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

  it('holds the picker and stage shapes while the manifest loads, then swaps in the content', async () => {
    const release = deferManifest()
    await renderPage()
    const status = container.querySelector('[role="status"]')
    expect(status?.textContent).toBe(copy.status.loading)
    expect(status?.classList.contains('cmp-visually-hidden')).toBe(true)
    expect(container.querySelector('.cmp-status, .cmp-stage, input[type="radio"]')).toBeNull()
    const picker = container.querySelector('.cmp-intro > .cmp-picker.cmp-placeholder')
    expect(picker?.getAttribute('aria-hidden')).toBe('true')
    expect(picker?.querySelectorAll('.cmp-sample > .cmp-thumb-frame')).toHaveLength(4)
    const stage = container.querySelector('.cmp-main > .cmp-stage-placeholder')
    expect(stage?.getAttribute('aria-hidden')).toBe('true')
    expect(stage?.querySelectorAll('.cmp-technique')).toHaveLength(4)
    expect(stage?.querySelectorAll('.cmp-view .cmp-media-frame')).toHaveLength(2)

    await act(async () => release(manifest))
    await settle()
    expect(container.querySelector('.cmp-placeholder')).toBeNull()
    expect(container.textContent).not.toContain(copy.status.loading)
    expect(container.querySelector('.cmp-stage')).not.toBeNull()
    expect(container.querySelectorAll('.cmp-picker .cmp-sample-input')).toHaveLength(3)
  })

  it('reports a manifest that cannot be loaded', async () => {
    respond({ error: true }, 500)
    await renderPage()
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('could not be loaded')
    expect(container.querySelector('.cmp-status')?.getAttribute('role')).toBe('alert')
    expect(container.querySelector('.cmp-placeholder')).toBeNull()
  })
})
