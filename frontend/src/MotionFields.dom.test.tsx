/** @vitest-environment jsdom */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MotionFields } from './MotionFields'
import type { MotionFieldsProps } from './MotionFields'
import { SMOOTHING_STEP, STEADINESS_STEP } from './MotionFields.constants'
import { studioCopy } from './locales/studioCopy'
import { MAX_SMOOTHING, MAX_STEADINESS } from './processing/bounds'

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

function show(overrides: Partial<MotionFieldsProps> = {}): MotionFieldsProps {
  const props: MotionFieldsProps = {
    steadiness: 12,
    smoothing: 0,
    onChange: vi.fn(),
    ...overrides,
  }
  const target = root ?? createRoot(container)
  act(() => target.render(<MotionFields {...props} />))
  return props
}

function slider(name: string): HTMLInputElement {
  const found = container.querySelector<HTMLInputElement>(`input[name="${name}"]`)
  if (found === null) throw new Error(`no slider ${name}`)
  return found
}

function labelOf(input: HTMLInputElement): string | null | undefined {
  return container.querySelector(`label[for="${input.id}"]`)?.textContent
}

function setValue(element: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
  setter?.call(element, value)
  act(() => {
    element.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

describe('motion fields', () => {
  it('groups both sliders in a native fieldset named by its visible legend', () => {
    show()
    const fieldset = container.querySelector('fieldset.motion-fields')
    expect(fieldset?.querySelector('legend')?.textContent).toBe(studioCopy.motion.legend)
    expect(studioCopy.motion.legend).toBe('Motion')
    expect(fieldset?.contains(slider('steadiness'))).toBe(true)
    expect(fieldset?.contains(slider('smoothing'))).toBe(true)
  })

  it('bounds steadiness to the engine range in steps of one and shows its value', () => {
    show({ steadiness: 12 })
    const range = slider('steadiness')
    expect(range.type).toBe('range')
    expect(range.min).toBe('0')
    expect(range.max).toBe(String(MAX_STEADINESS))
    expect(range.step).toBe(String(STEADINESS_STEP))
    expect(range.step).toBe('1')
    expect(range.value).toBe('12')
    expect(labelOf(range)).toBe('Steadiness')
    expect(range.getAttribute('aria-valuetext')).toBe('12')
    expect(container.querySelector(`output[for="${range.id}"]`)?.textContent).toBe('12')
  })

  it('bounds smoothing to the engine range in five percent steps and reads it as a percent', () => {
    show({ smoothing: 40 })
    const range = slider('smoothing')
    expect(range.min).toBe('0')
    expect(range.max).toBe(String(MAX_SMOOTHING))
    expect(range.step).toBe(String(SMOOTHING_STEP))
    expect(range.step).toBe('5')
    expect(range.value).toBe('40')
    expect(labelOf(range)).toBe('Smoothing')
    expect(range.getAttribute('aria-valuetext')).toBe('40%')
    expect(container.querySelector(`output[for="${range.id}"]`)?.textContent).toBe('40%')
  })

  it('describes each slider with its own visible hint', () => {
    show()
    const hints = new Set<string>()
    for (const [name, hint] of [
      ['steadiness', studioCopy.motion.steadiness.hint],
      ['smoothing', studioCopy.motion.smoothing.hint],
    ] as const) {
      const ids = slider(name).getAttribute('aria-describedby')?.split(' ') ?? []
      expect(ids).toHaveLength(1)
      const note = document.getElementById(ids[0] ?? '')
      expect(note?.textContent).toBe(hint)
      expect(note?.classList).toContain('field-note')
      expect(note?.classList).not.toContain('visually-hidden')
      hints.add(ids[0] ?? '')
    }
    expect(hints.size).toBe(2)
  })

  it('keeps the label names fixed while the values change', () => {
    show({ steadiness: 0, smoothing: 0 })
    show({ steadiness: 64, smoothing: 90 })
    expect(labelOf(slider('steadiness'))).toBe('Steadiness')
    expect(labelOf(slider('smoothing'))).toBe('Smoothing')
    expect(slider('steadiness').getAttribute('aria-valuetext')).toBe('64')
    expect(slider('smoothing').getAttribute('aria-valuetext')).toBe('90%')
  })

  it('reports each change as a number for its own setting', () => {
    const props = show()
    setValue(slider('steadiness'), '20')
    expect(props.onChange).toHaveBeenLastCalledWith('steadiness', 20)
    setValue(slider('smoothing'), '35')
    expect(props.onChange).toHaveBeenLastCalledWith('smoothing', 35)
    expect(props.onChange).toHaveBeenCalledTimes(2)
  })

  it('keeps both sliders enabled, native and focusable', () => {
    show()
    for (const name of ['steadiness', 'smoothing']) {
      const control = slider(name)
      expect(control.disabled).toBe(false)
      act(() => control.focus())
      expect(document.activeElement).toBe(control)
    }
  })
})

describe('motion fields: comparison link', () => {
  it('adds no link unless a comparison page is given', () => {
    show()
    expect(container.querySelector('a')).toBeNull()
  })

  it('links the comparison page in a new tab, inside the motion group', () => {
    show({ compareHref: '/compare.html' })
    const link = container.querySelector<HTMLAnchorElement>('fieldset.motion-fields a')
    expect(link?.getAttribute('href')).toBe('/compare.html')
    expect(link?.target).toBe('_blank')
    expect(link?.textContent).toBe(`${studioCopy.motion.compareLink}↗ ${studioCopy.newTab}`)
  })
})
