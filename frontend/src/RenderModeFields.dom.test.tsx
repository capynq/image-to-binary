/** @vitest-environment jsdom */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RenderModeFields } from './RenderModeFields'
import type { RenderModeFieldsProps } from './RenderModeFields'
import { studioCopy } from './locales/studioCopy'
import { MODE_SAMPLES } from './modeSamples.constants'
import { DEFAULT_RAMP, RENDER_MODE_NAMES, samplingForMode } from './processing/protocol'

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

function show(overrides: Partial<RenderModeFieldsProps> = {}): RenderModeFieldsProps {
  const props: RenderModeFieldsProps = {
    mode: 'binary',
    rampDraft: DEFAULT_RAMP,
    threshold: 128,
    invert: false,
    onModeChange: vi.fn(),
    onRampDraftChange: vi.fn(),
    onThresholdChange: vi.fn(),
    ...overrides,
  }
  const target = root ?? createRoot(container)
  act(() => target.render(<RenderModeFields {...props} />))
  return props
}

function radio(value: string): HTMLInputElement {
  const found = container.querySelector<HTMLInputElement>(`input[type="radio"][value="${value}"]`)
  if (found === null) throw new Error(`no radio for ${value}`)
  return found
}

function rampInput(): HTMLInputElement | null {
  return container.querySelector<HTMLInputElement>('input[name="ramp"]')
}

function typeInto(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  setter?.call(input, value)
  act(() => {
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

describe('render mode fields', () => {
  it('offers classic binary, ASCII, block and contour as tiles, with classic binary selected by default', () => {
    show()
    const labels = [...container.querySelectorAll('.mode-option .choice-label')].map(
      (label) => label.textContent,
    )
    expect(labels).toEqual(['Classic binary', 'ASCII', 'Block', 'Contour'])
    expect(radio('binary').checked).toBe(true)
    expect(radio('ascii').checked).toBe(false)
    expect(radio('block').checked).toBe(false)
    expect(radio('contour').checked).toBe(false)
    const options = container.querySelector('.mode-options')
    expect(options?.classList).toContain('mode-tiles')
    expect(options?.classList).toContain('segmented-columns-2')
    expect(rampInput()).toBeNull()
    expect(container.querySelector('legend')?.textContent).toBe('Render mode')
  })

  it("draws each tile with the engine's own sample, every row intact and hidden from assistive technology", () => {
    show()
    for (const mode of RENDER_MODE_NAMES) {
      const tile = radio(mode).closest('label')
      const visual = tile?.querySelector('.choice-visual')
      expect(visual?.getAttribute('aria-hidden')).toBe('true')
      const rows = [...(visual?.querySelectorAll('.mode-sample-row') ?? [])].map(
        (row) => row.textContent,
      )
      expect(rows).toEqual(MODE_SAMPLES[mode])
      expect(rows).toHaveLength(8)
      for (const row of rows) expect([...(row ?? '')]).toHaveLength(20)
    }
  })

  it('names each radio by its mode label alone, so the sample is never read out', () => {
    show()
    for (const mode of RENDER_MODE_NAMES) {
      const tile = radio(mode).closest('label')
      const walker = document.createTreeWalker(tile as Node, NodeFilter.SHOW_TEXT)
      const spoken: string[] = []
      for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
        if (node.parentElement?.closest('[aria-hidden="true"]') === null) {
          spoken.push(node.textContent ?? '')
        }
      }
      expect(spoken.join('')).toBe(studioCopy.renderMode.labels[mode])
      expect(radio(mode).hasAttribute('aria-describedby')).toBe(false)
    }
  })

  it('reports mode choices through the native radio buttons', () => {
    const props = show()
    act(() => radio('ascii').click())
    expect(props.onModeChange).toHaveBeenCalledWith('ascii')
    act(() => radio('block').click())
    expect(props.onModeChange).toHaveBeenLastCalledWith('block')
    act(() => radio('contour').click())
    expect(props.onModeChange).toHaveBeenLastCalledWith('contour')
  })

  it('shows the threshold directly under the tiles for classic binary only', () => {
    const props = show({ threshold: 90 })
    const threshold = container.querySelector<HTMLInputElement>('input#threshold')
    expect(threshold?.value).toBe('90')
    expect(container.querySelector(`label[for="threshold"]`)?.textContent).toBe(
      studioCopy.renderMode.threshold,
    )
    typeInto(threshold as HTMLInputElement, '100')
    expect(props.onThresholdChange).toHaveBeenLastCalledWith(100)
    for (const mode of ['ascii', 'block', 'contour'] as const) {
      show({ mode })
      expect(container.querySelector('input#threshold')).toBeNull()
    }
  })

  it('adds no control and no note for block or contour', () => {
    for (const mode of ['block', 'contour'] as const) {
      show({ mode, rampDraft: '' })
      expect(radio(mode).checked).toBe(true)
      expect(samplingForMode(mode)).toBe('average')
      expect(rampInput()).toBeNull()
      expect(container.querySelector('input#threshold')).toBeNull()
      expect(container.querySelector('.field-error')).toBeNull()
      expect(container.querySelector('.field-note')).toBeNull()
    }
  })

  it('shows the ramp field for ASCII with the default ramp and no help note', () => {
    show({ mode: 'ascii' })
    const input = rampInput()
    expect(input?.value).toBe(DEFAULT_RAMP)
    expect(input?.getAttribute('aria-invalid')).toBe('false')
    expect(input?.hasAttribute('aria-describedby')).toBe(false)
    expect(container.querySelector('.field-note')).toBeNull()
    expect(container.querySelector('label[for="' + input?.id + '"]')?.textContent).toBe(
      'Ramp, least ink first',
    )
  })

  it('links an invalid ramp to its error and keeps the error in a polite live region', () => {
    const props = show({ mode: 'ascii', rampDraft: '' })
    const input = rampInput()
    const error = container.querySelector<HTMLElement>('.field-error')
    expect(error?.textContent).toBe('Not applied: ramp must contain at least one character.')
    expect(error?.getAttribute('aria-live')).toBe('polite')
    expect(input?.getAttribute('aria-invalid')).toBe('true')
    expect(input?.getAttribute('aria-describedby')?.split(' ')).toEqual([error?.id])
    expect(props.onRampDraftChange).not.toHaveBeenCalled()
  })

  it('reports each typed ramp and clears the link when the ramp is valid', () => {
    const props = show({ mode: 'ascii' })
    typeInto(rampInput() as HTMLInputElement, 'café')
    expect(props.onRampDraftChange).toHaveBeenLastCalledWith('café')
    show({ mode: 'ascii', rampDraft: '.#@' })
    const input = rampInput()
    const error = container.querySelector<HTMLElement>('.field-error')
    expect(error?.textContent).toBe('')
    expect(input?.getAttribute('aria-invalid')).toBe('false')
    expect(input?.hasAttribute('aria-describedby')).toBe(false)
  })

  it('names the length failure for a ramp longer than sixty-four characters', () => {
    show({ mode: 'ascii', rampDraft: 'a'.repeat(65) })
    expect(container.querySelector('.field-error')?.textContent).toBe(
      'Not applied: ramp must be at most 64 characters.',
    )
  })

  it('does not treat an invalid draft as a problem outside ASCII mode', () => {
    show({ mode: 'block', rampDraft: '' })
    expect(rampInput()).toBeNull()
    expect(container.querySelector('.field-error')).toBeNull()
  })

  it('keeps every control a native, focusable element', () => {
    show({ mode: 'ascii' })
    for (const value of ['binary', 'ascii', 'block', 'contour']) {
      const control = radio(value)
      expect(control.type).toBe('radio')
      expect(control.disabled).toBe(false)
      act(() => control.focus())
      expect(document.activeElement).toBe(control)
    }
    const input = rampInput()
    act(() => input?.focus())
    expect(document.activeElement).toBe(input)
  })
})
