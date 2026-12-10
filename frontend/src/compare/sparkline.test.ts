import { describe, expect, it } from 'vitest'
import { pointX, pointY, sparklineLength, sparklineMax, sparklinePath } from './sparkline'
import type { SparkGeometry } from './sparkline'

const box: SparkGeometry = { width: 100, height: 50, padX: 0, padY: 0 }

describe('sparklineMax', () => {
  it('rounds the largest share up to the next step', () => {
    expect(sparklineMax([[0, 0.34, 0.37], [0.05]])).toBe(0.4)
    expect(sparklineMax([[0.4]])).toBe(0.4)
  })

  it('keeps a floor for all-zero or empty series', () => {
    expect(sparklineMax([[0, 0]])).toBe(0.05)
    expect(sparklineMax([])).toBe(0.05)
  })

  it('never exceeds the full share and ignores non-finite values', () => {
    expect(sparklineMax([[0.99, Number.NaN]])).toBe(1)
  })
})

describe('sparklineLength', () => {
  it('uses the longest series', () => {
    expect(sparklineLength([[1, 2], [1, 2, 3], []])).toBe(3)
    expect(sparklineLength([])).toBe(0)
  })
})

describe('points', () => {
  it('spreads points across the width', () => {
    expect(pointX(0, 5, box)).toBe(0)
    expect(pointX(4, 5, box)).toBe(100)
    expect(pointX(2, 5, box)).toBe(50)
    expect(pointX(0, 1, box)).toBe(50)
  })

  it('maps shares onto the height with zero at the bottom', () => {
    expect(pointY(0, 0.5, box)).toBe(50)
    expect(pointY(0.5, 0.5, box)).toBe(0)
    expect(pointY(0.25, 0.5, box)).toBe(25)
    expect(pointY(2, 0.5, box)).toBe(0)
    expect(pointY(0.25, 0, box)).toBe(50)
  })
})

describe('sparklinePath', () => {
  it('draws nothing for an empty series', () => {
    expect(sparklinePath([], 3, 0.5, box)).toBe('')
  })

  it('draws a dot for a single value', () => {
    expect(sparklinePath([0.25], 1, 0.5, box)).toBe('M50,25h0')
  })

  it('draws a line on the shared axis, so a shorter series ends early', () => {
    expect(sparklinePath([0, 0.5], 3, 0.5, box)).toBe('M0,50L50,0')
    expect(sparklinePath([0, 0.5, 0.25], 3, 0.5, box)).toBe('M0,50L50,0L100,25')
  })

  it('stretches a series longer than the stated axis instead of overflowing', () => {
    expect(sparklinePath([0, 0, 0], 2, 0.5, box)).toBe('M0,50L50,50L100,50')
  })
})
