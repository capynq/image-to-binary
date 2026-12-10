import { describe, expect, it } from 'vitest'
import { classicCropStart, cropZoneFrom } from './glyphCrop'
import { CLASSIC_FIT_CELL_SIZE } from './glyphCrop.constants'
import { MAX_CELL_SIZE, MAX_FONT_SIZE, MIN_CELL_SIZE, MIN_FONT_SIZE } from './processing/bounds'

describe('classic glyph crop table', () => {
  it('has one frozen entry for every font size, never needing less room for a larger size', () => {
    expect(Object.isFrozen(CLASSIC_FIT_CELL_SIZE)).toBe(true)
    const sizes = Object.keys(CLASSIC_FIT_CELL_SIZE).map(Number)
    const expected = Array.from(
      { length: MAX_FONT_SIZE - MIN_FONT_SIZE + 1 },
      (_, index) => MIN_FONT_SIZE + index,
    )
    expect(sizes).toEqual(expected)
    let previous = 0
    for (const size of expected) {
      const fit = CLASSIC_FIT_CELL_SIZE[size] ?? MAX_CELL_SIZE + 1
      expect(fit).toBeGreaterThanOrEqual(previous)
      previous = fit
    }
  })

  it('leaves the studio defaults uncropped and hatches the startup preset', () => {
    expect(CLASSIC_FIT_CELL_SIZE[16]).toBeLessThanOrEqual(12)
    expect(classicCropStart(12)).toBeGreaterThan(16)
    expect(classicCropStart(5)).toBeLessThanOrEqual(14)
  })

  it('finds where cropping starts for a cell size', () => {
    expect(classicCropStart(5)).toBe(MIN_FONT_SIZE)
    expect(classicCropStart(6)).toBe(MIN_FONT_SIZE)
    expect(classicCropStart(7)).toBe(10)
    expect(classicCropStart(12)).toBe(19)
    expect(classicCropStart(13)).toBe(20)
    expect(classicCropStart(19)).toBe(MAX_FONT_SIZE - 1)
    expect(classicCropStart(20)).toBeNull()
    expect(classicCropStart(22)).toBeNull()
    expect(classicCropStart(23)).toBeNull()
    expect(classicCropStart(MAX_CELL_SIZE)).toBeNull()
  })

  it('agrees with the table for every cell and font size', () => {
    for (let cell = MIN_CELL_SIZE; cell <= MAX_CELL_SIZE; cell += 1) {
      const start = classicCropStart(cell)
      for (let font = MIN_FONT_SIZE; font <= MAX_FONT_SIZE; font += 1) {
        const crops = cell < (CLASSIC_FIT_CELL_SIZE[font] ?? Infinity)
        expect(crops).toBe(start !== null && font >= start)
      }
    }
  })

  it('starts the zone half a step before the first cropping size', () => {
    const step = 1 / (MAX_FONT_SIZE - MIN_FONT_SIZE)
    expect(cropZoneFrom(MIN_FONT_SIZE)).toBeCloseTo(-step / 2)
    expect(cropZoneFrom(16)).toBeCloseTo(7.5 * step)
    expect(cropZoneFrom(MAX_FONT_SIZE)).toBeCloseTo(1 - step / 2)
  })
})
