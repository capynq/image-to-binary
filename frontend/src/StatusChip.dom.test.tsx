/** @vitest-environment jsdom */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { StatusChip } from './StatusChip'
import type { StatusChipState } from './StatusChip'
import { studioCopy } from './locales/studioCopy'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

function show(label: string, state: StatusChipState): HTMLElement {
  act(() => root.render(<StatusChip label={label} state={state} />))
  const chip = container.querySelector<HTMLElement>('.status-chip')
  if (chip === null) throw new Error('no chip')
  return chip
}

describe('StatusChip', () => {
  it('writes every state out in its label, so the dot is never the only cue', () => {
    const states: ReadonlyArray<[StatusChipState, string]> = [
      ['idle', studioCopy.status.idle],
      ['busy', studioCopy.status.updating],
      ['ready', studioCopy.status.ready],
      ['stale', studioCopy.status.stale],
      ['attention', studioCopy.status.error],
    ]
    for (const [state, label] of states) {
      const chip = show(label, state)
      expect(chip.dataset.state).toBe(state)
      expect(chip.querySelector('.status-text')?.textContent).toBe(label)
      expect(chip.querySelector('.status-dot')).not.toBeNull()
    }
  })

  it('marks a failed action as needing attention, hidden from assistive technology', () => {
    const chip = show(studioCopy.status.error, 'attention')
    expect(chip.dataset.state).toBe('attention')
    expect(chip.textContent).toBe('Action needs attention')
    expect(chip.getAttribute('aria-hidden')).toBe('true')
  })
})
