import { describe, expect, it } from 'vitest'
import type { CompareVariant } from './manifest'
import {
  ownReadings,
  ownScaleNote,
  relativeReadings,
  stepChangeLine,
  stepSizeLine,
  techniqueSummary,
} from './metricText'

function variant(id: string, bytes: number, meanChange: number, width = 300): CompareVariant {
  return {
    id,
    label: id,
    file: `${id}.gif`,
    heatmap: `${id}-changes.gif`,
    bytes,
    width,
    height: 200,
    frames: 3,
    meanChange,
    perFrameChange: [0, meanChange],
  }
}

const before = { variant: variant('before', 400_000, 0.4), name: 'Before' }
const encoding = { variant: variant('encoding', 400_000, 0.4), name: 'New encoding' }

describe('step lines', () => {
  it('covers every change comparison', () => {
    expect(stepChangeLine({ kind: 'calmer', factor: 4.12 }, 'X')).toBe('4.1× calmer than X alone')
    expect(stepChangeLine({ kind: 'busier', factor: 12.4 }, 'X')).toBe('12× busier than X alone')
    expect(stepChangeLine({ kind: 'same' }, 'X')).toBe('About as busy as X alone')
    expect(stepChangeLine({ kind: 'still' }, 'X')).toBe('Nothing changes, unlike X alone')
  })

  it('covers every size comparison', () => {
    expect(stepSizeLine({ kind: 'smaller', percent: 48 }, 'X')).toBe('48% smaller than X alone')
    expect(stepSizeLine({ kind: 'larger', percent: 3 }, 'X')).toBe('3% larger than X alone')
    expect(stepSizeLine({ kind: 'same' }, 'X')).toBe('About the same size as X alone')
  })
})

describe('techniqueSummary', () => {
  it('scores a like-for-like technique against the baseline', () => {
    expect(techniqueSummary(before.variant, variant('steady', 100_000, 0.05), true)).toBe(
      'vs Before: 8.0× calmer · 75% smaller',
    )
    expect(techniqueSummary(before.variant, encoding.variant, true)).toBe(
      'vs Before: About as busy · About the same size',
    )
    expect(techniqueSummary(undefined, encoding.variant, true)).toBeNull()
  })

  it("shows only a different style's own numbers", () => {
    const contour = variant('contour', 113_437, 0.005, 576)
    expect(techniqueSummary(before.variant, contour, false)).toBe('113 KB · 0.5% changing')
    expect(techniqueSummary(undefined, contour, false)).toBe('113 KB · 0.5% changing')
  })
})

describe('readings', () => {
  it('adds step lines only when a step is given', () => {
    const steady = { variant: variant('steady', 412_000, 0.5), name: 'Steady' }
    const withStep = relativeReadings(before, steady, encoding)
    expect(withStep.map((reading) => reading.value)).toEqual(['1.3× busier', '3% larger'])
    expect(withStep.map((reading) => reading.step)).toEqual([
      '1.3× busier than New encoding alone',
      '3% larger than New encoding alone',
    ])
    expect(relativeReadings(before, steady, undefined).map((reading) => reading.step)).toEqual([
      null,
      null,
    ])
  })

  it('reports own numbers and the size note for a different style', () => {
    const contour = { variant: variant('contour', 113_437, 0.005, 576), name: 'Contour' }
    expect(ownReadings(contour).map((reading) => [reading.value, reading.detail])).toEqual([
      ['0.5%', 'of pixels change per frame with Contour'],
      ['113 KB', 'for the Contour GIF'],
    ])
    expect(ownScaleNote(before, contour)).toBe(
      "Contour is a different style, drawn at 576\u00a0×\u00a0200 instead of 300\u00a0×\u00a0200, so it isn't scored against Before.",
    )
  })
})
