import { describe, expect, it } from 'vitest'
import { compareChange, compareSize, formatFactor, formatKilobytes, formatShare } from './metrics'

describe('compareSize', () => {
  it('reports a smaller file as a rounded percentage', () => {
    expect(compareSize(1_488_407, 600_000)).toEqual({ kind: 'smaller', percent: 60 })
  })

  it('reports a larger file', () => {
    expect(compareSize(1000, 1500)).toEqual({ kind: 'larger', percent: 50 })
  })

  it('treats a difference under one percent as the same size', () => {
    expect(compareSize(1000, 996)).toEqual({ kind: 'same' })
  })

  it('returns null for an unusable baseline', () => {
    expect(compareSize(0, 10)).toBeNull()
    expect(compareSize(-1, 10)).toBeNull()
    expect(compareSize(Number.NaN, 10)).toBeNull()
    expect(compareSize(10, Number.POSITIVE_INFINITY)).toBeNull()
  })
})

describe('compareChange', () => {
  it('reports how many times calmer a variant is', () => {
    const result = compareChange(0.34, 0.068)
    expect(result?.kind).toBe('calmer')
    expect(result && 'factor' in result ? result.factor : 0).toBeCloseTo(5)
  })

  it('reports a busier variant', () => {
    const result = compareChange(0.1, 0.3)
    expect(result?.kind).toBe('busier')
    expect(result && 'factor' in result ? result.factor : 0).toBeCloseTo(3)
  })

  it('treats near-equal shares as the same', () => {
    expect(compareChange(0.3, 0.29)).toEqual({ kind: 'same' })
    expect(compareChange(0, 0)).toEqual({ kind: 'same' })
  })

  it('never divides by zero', () => {
    expect(compareChange(0.3, 0)).toEqual({ kind: 'still' })
    expect(compareChange(0, 0.2)).toBeNull()
    expect(compareChange(Number.NaN, 0.2)).toBeNull()
  })
})

describe('formatting', () => {
  it('formats kilobytes with grouping', () => {
    expect(formatKilobytes(1_488_407)).toBe('1,488')
    expect(formatKilobytes(354_300)).toBe('354')
    expect(formatKilobytes(-5)).toBe('0')
  })

  it('formats shares as percentages with a decimal only below 10 %', () => {
    expect(formatShare(0.3388)).toBe('34')
    expect(formatShare(0.0612)).toBe('6.1')
    expect(formatShare(0)).toBe('0')
    expect(formatShare(1.4)).toBe('100')
    expect(formatShare(Number.NaN)).toBe('0')
  })

  it('formats factors with a decimal only below 10', () => {
    expect(formatFactor(5.5555)).toBe('5.6')
    expect(formatFactor(12.4)).toBe('12')
  })
})
