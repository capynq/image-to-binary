import { describe, expect, it } from 'vitest'
import { cacheableFrames } from './frameBudget'

describe('cacheableFrames', () => {
  it('keeps every frame of a small track', () => {
    expect(cacheableFrames(300, 200, 15, 24 * 1024 * 1024)).toBe(15)
  })

  it('keeps only the leading frames that fit the budget', () => {
    const frameBytes = 400 * 300 * 4
    expect(cacheableFrames(400, 300, 114, frameBytes * 10 + 1)).toBe(10)
  })

  it('keeps nothing for an empty budget or invalid input', () => {
    expect(cacheableFrames(400, 300, 114, 0)).toBe(0)
    expect(cacheableFrames(Number.NaN, 300, 114, 1e9)).toBe(0)
    expect(cacheableFrames(400, 300, -3, 1e9)).toBe(0)
  })
})
