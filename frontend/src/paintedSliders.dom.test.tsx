/** @vitest-environment jsdom */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { classicCropStart, cropZoneFrom } from './glyphCrop'
import { studioCopy } from './locales/studioCopy'
import { DEFAULT_SETTINGS } from './processing/types'
import type { StudioSettings } from './processing/types'
import { RenderingSection } from './RenderingSection'
import type { RenderingSectionProps } from './RenderingSection'
import { THRESHOLD_TONES } from './sliderPaints.constants'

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

function show(settings: Partial<StudioSettings> = {}): RenderingSectionProps {
  const props: RenderingSectionProps = {
    settings: { ...DEFAULT_SETTINGS, ...settings },
    rampDraft: DEFAULT_SETTINGS.ramp,
    foregroundDraft: DEFAULT_SETTINGS.foreground,
    backgroundDraft: DEFAULT_SETTINGS.background,
    animated: true,
    compareHref: null,
    onSizeChange: vi.fn(),
    onModeChange: vi.fn(),
    onRampDraftChange: vi.fn(),
    onColourChange: vi.fn(),
    onColourDraftChange: vi.fn(),
    onColorModeChange: vi.fn(),
    onContrastChange: vi.fn(),
    onInvertChange: vi.fn(),
    onMotionChange: vi.fn(),
  }
  const target = root ?? createRoot(container)
  act(() => target.render(<RenderingSection {...props} />))
  return props
}

function slider(name: string): HTMLInputElement {
  const found = container.querySelector<HTMLInputElement>(`input[type="range"][name="${name}"]`)
  if (found === null) throw new Error(`no slider ${name}`)
  return found
}

function trackOf(input: HTMLInputElement): HTMLElement {
  const track = input.parentElement
  if (track === null || !track.classList.contains('slider-track')) throw new Error('no track')
  return track
}

function endsOf(input: HTMLInputElement): HTMLElement {
  const ends = trackOf(input).nextElementSibling
  if (!(ends instanceof HTMLElement) || !ends.classList.contains('slider-ends')) {
    throw new Error('no ends')
  }
  return ends
}

function captions(input: HTMLInputElement): Record<string, string> {
  return Object.fromEntries(
    [...endsOf(input).querySelectorAll<HTMLElement>('.slider-end')].map((end) => [
      [...end.classList].find((name) => name.startsWith('is-') && name !== 'is-flush') ?? '',
      end.textContent ?? '',
    ]),
  )
}

function setValue(element: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  setter?.call(element, value)
  act(() => {
    element.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

const NATIVE = [
  { name: 'threshold', id: 'threshold', min: '0', max: '255', step: null, text: '128' },
  { name: 'cellSize', id: 'cell-size', min: '5', max: '30', step: null, text: '12px' },
  { name: 'fontSize', id: 'font-size', min: '8', max: '30', step: null, text: '16px' },
  { name: 'contrast', id: null, min: '-100', max: '100', step: '1', text: '0' },
  { name: 'steadiness', id: null, min: '0', max: '64', step: '1', text: '12' },
  { name: 'smoothing', id: null, min: '0', max: '90', step: '5', text: '0%' },
] as const

describe('painted sliders', () => {
  it('keep every native range attribute, label and output of the plain slider', () => {
    show()
    for (const expected of NATIVE) {
      const input = slider(expected.name)
      if (expected.id !== null) expect(input.id).toBe(expected.id)
      expect(input.type).toBe('range')
      expect(input.min).toBe(expected.min)
      expect(input.max).toBe(expected.max)
      expect(input.getAttribute('step')).toBe(expected.step)
      expect(input.getAttribute('aria-valuetext')).toBe(expected.text)
      expect(input.getAttribute('autocomplete')).toBe('off')
      expect(input.hasAttribute('aria-describedby')).toBe(false)
      expect(input.disabled).toBe(false)
      const heading = trackOf(input).previousElementSibling
      expect(heading?.classList.contains('range-heading')).toBe(true)
      expect(heading?.querySelector(`label[for="${input.id}"]`)).not.toBeNull()
      expect(heading?.querySelector(`output[for="${input.id}"]`)?.textContent).toBe(expected.text)
    }
  })

  it('hide every paint and caption row from assistive technology and keep the names', () => {
    show()
    const labels = {
      threshold: studioCopy.renderMode.threshold,
      cellSize: studioCopy.size.cellSize,
      fontSize: studioCopy.size.fontSize,
      contrast: studioCopy.colour.contrast,
      steadiness: studioCopy.motion.steadiness.label,
      smoothing: studioCopy.motion.smoothing.label,
    }
    for (const [name, label] of Object.entries(labels)) {
      const input = slider(name)
      expect(container.querySelector(`label[for="${input.id}"]`)?.textContent).toBe(label)
      const paint = trackOf(input).querySelector('.slider-paint')
      expect(paint?.getAttribute('aria-hidden')).toBe('true')
      expect(input.nextElementSibling).toBe(paint)
      expect(endsOf(input).getAttribute('aria-hidden')).toBe('true')
    }
    expect(container.querySelectorAll('.slider-track')).toHaveLength(6)
    expect(container.querySelectorAll('.slider-ends')).toHaveLength(6)
  })

  it('caption both ends of each track with what that end means', () => {
    show({ cellSize: 30 })
    const { size, colour, motion, renderMode } = studioCopy
    expect(captions(slider('threshold'))).toEqual({
      'is-start': renderMode.thresholdEnds.plain.start,
      'is-end': renderMode.thresholdEnds.plain.end,
    })
    expect(captions(slider('cellSize'))).toEqual({
      'is-start': size.cellSizeEnds.start,
      'is-end': size.cellSizeEnds.end,
    })
    expect(captions(slider('fontSize'))).toEqual({
      'is-start': size.fontSizeEnds.start,
      'is-end': size.fontSizeEnds.end,
    })
    expect(captions(slider('contrast'))).toEqual({
      'is-start': colour.contrastEnds.start,
      'is-middle': colour.contrastEnds.middle,
      'is-end': colour.contrastEnds.end,
    })
    expect(captions(slider('steadiness'))).toEqual({
      'is-start': motion.steadiness.ends.start,
      'is-end': motion.steadiness.ends.end,
    })
    expect(captions(slider('smoothing'))).toEqual({
      'is-start': motion.smoothing.ends.start,
      'is-end': motion.smoothing.ends.end,
    })
    expect(renderMode.thresholdEnds.plain).toEqual({ start: 'darker → 1', end: 'lighter → 0' })
  })

  it('places each paint at the value along the thumb travel', () => {
    show({ threshold: 51, cellSize: 30, fontSize: 8, contrast: 50 })
    const ratio = (name: string) =>
      Number(trackOf(slider(name)).style.getPropertyValue('--slider-ratio'))
    expect(ratio('threshold')).toBeCloseTo(0.2)
    expect(ratio('cellSize')).toBe(1)
    expect(ratio('fontSize')).toBe(0)
    expect(ratio('contrast')).toBeCloseTo(0.75)
  })

  it('swaps the threshold tone axis and its captions with Invert tones', () => {
    show()
    const paint = () => container.querySelector('.threshold-paint')
    const { plain, inverted } = studioCopy.renderMode.thresholdEnds
    expect(paint()?.getAttribute('data-tone')).toBe(THRESHOLD_TONES.plain)
    expect(captions(slider('threshold'))).toEqual({ 'is-start': plain.start, 'is-end': plain.end })
    show({ invert: true })
    expect(paint()?.getAttribute('data-tone')).toBe(THRESHOLD_TONES.inverted)
    expect(captions(slider('threshold'))).toEqual({
      'is-start': inverted.start,
      'is-end': inverted.end,
    })
    expect(inverted).toEqual({ start: 'lighter → 1', end: 'darker → 0' })
    expect(paint()?.querySelector('.threshold-mark.is-one')?.textContent).toBe('1')
    expect(paint()?.querySelector('.threshold-mark.is-zero')?.textContent).toBe('0')
  })

  it('hatches the cropped font sizes in classic binary from the table boundary', () => {
    for (const [cellSize, start] of [
      [5, 8],
      [7, 10],
      [12, 19],
      [13, 20],
      [19, 29],
    ] as const) {
      show({ cellSize })
      expect(classicCropStart(cellSize)).toBe(start)
      const zone = container.querySelector<HTMLElement>('.font-paint-crop')
      expect(zone?.getAttribute('data-crop-start')).toBe(String(start))
      expect(Number(zone?.style.getPropertyValue('--crop-from'))).toBeCloseTo(cropZoneFrom(start))
      const caption = endsOf(slider('fontSize')).querySelector<HTMLElement>('.is-zone')
      expect(caption?.textContent).toBe(studioCopy.size.cropped)
      expect(Number(caption?.style.getPropertyValue('--zone-from'))).toBeCloseTo(
        cropZoneFrom(start),
      )
    }
  })

  it('keeps the thumb out of the zone at the defaults and inside it for the startup preset', () => {
    show()
    const start = () =>
      Number(container.querySelector('.font-paint-crop')?.getAttribute('data-crop-start'))
    expect(start()).toBeGreaterThan(DEFAULT_SETTINGS.fontSize)
    show({ cellSize: 5, fontSize: 14 })
    expect(start()).toBeLessThanOrEqual(14)
  })

  it('makes room for the crop caption at either end of the font size track', () => {
    const { fontSizeEnds, cropped } = studioCopy.size
    show({ cellSize: 5 })
    expect(captions(slider('fontSize'))).toEqual({ 'is-zone': cropped, 'is-end': fontSizeEnds.end })
    show({ cellSize: 12 })
    expect(captions(slider('fontSize'))).toEqual({
      'is-start': fontSizeEnds.start,
      'is-zone': cropped,
      'is-end': fontSizeEnds.end,
    })
    show({ cellSize: 19 })
    expect(captions(slider('fontSize'))).toEqual({
      'is-start': fontSizeEnds.start,
      'is-zone': cropped,
    })
    expect(endsOf(slider('fontSize')).querySelector('.is-zone.is-flush')).not.toBeNull()
  })

  it('draws no crop zone once the cell holds every glyph, or outside classic binary', () => {
    for (const cellSize of [20, 22, 23]) {
      show({ cellSize })
      expect(container.querySelector('.font-paint-crop')).toBeNull()
      expect(endsOf(slider('fontSize')).querySelector('.is-zone')).toBeNull()
    }
    for (const mode of ['ascii', 'block', 'contour'] as const) {
      show({ mode, cellSize: 5, fontSize: 30 })
      expect(container.querySelector('.font-paint')).not.toBeNull()
      expect(container.querySelector('.font-paint-crop')).toBeNull()
      expect(captions(slider('fontSize'))).toEqual({
        'is-start': studioCopy.size.fontSizeEnds.start,
        'is-end': studioCopy.size.fontSizeEnds.end,
      })
    }
  })

  it('reports each slider change at once, with no delay of its own', () => {
    const props = show()
    setValue(slider('cellSize'), '20')
    expect(props.onSizeChange).toHaveBeenLastCalledWith('cellSize', 20)
    setValue(slider('threshold'), '90')
    expect(props.onSizeChange).toHaveBeenLastCalledWith('threshold', 90)
    setValue(slider('contrast'), '-40')
    expect(props.onContrastChange).toHaveBeenLastCalledWith(-40)
    setValue(slider('smoothing'), '45')
    expect(props.onMotionChange).toHaveBeenLastCalledWith('smoothing', 45)
  })
})
