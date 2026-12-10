import { describe, expect, it } from 'vitest'
import type { CompareSample, CompareVariant } from './manifest'
import { availableTechniques, resolveTechnique, stepBase } from './techniques'

function variant(id: string): CompareVariant {
  return {
    id,
    label: id,
    file: `${id}.gif`,
    heatmap: `${id}-changes.gif`,
    bytes: 1,
    width: 1,
    height: 1,
    frames: 1,
    meanChange: 0,
    perFrameChange: [0],
  }
}

function sample(ids: string[]): CompareSample {
  return {
    id: 's',
    file: 's.gif',
    width: 1,
    height: 1,
    frames: 1,
    bytes: 1,
    variants: ids.map(variant),
  }
}

describe('techniques', () => {
  it('lists techniques in display order and ignores the baseline and unknown ids', () => {
    expect(availableTechniques(sample(['contour', 'before', 'steady', 'extra']))).toEqual([
      'steady',
      'contour',
    ])
    expect(availableTechniques(sample(['smooth', 'encoding', 'before', 'steady']))).toEqual([
      'encoding',
      'steady',
      'smooth',
    ])
  })

  it('finds the step a technique builds on only when the sample has it', () => {
    const full = sample(['encoding', 'before', 'steady', 'smooth', 'contour'])
    expect(stepBase(full, 'steady')?.id).toBe('encoding')
    expect(stepBase(full, 'smooth')?.id).toBe('encoding')
    expect(stepBase(full, 'encoding')).toBeUndefined()
    expect(stepBase(full, 'contour')).toBeUndefined()
    expect(stepBase(full, null)).toBeUndefined()
    expect(stepBase(sample(['before', 'steady']), 'steady')).toBeUndefined()
  })

  it('keeps the preferred technique when present', () => {
    expect(resolveTechnique(sample(['before', 'steady', 'contour']), 'contour')).toBe('contour')
  })

  it('falls back to the first available technique, or null with only the baseline', () => {
    expect(resolveTechnique(sample(['before', 'smooth']), 'steady')).toBe('smooth')
    expect(resolveTechnique(sample(['before']), 'steady')).toBeNull()
  })
})
