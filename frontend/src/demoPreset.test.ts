import { describe, expect, it } from 'vitest'
import { DEMO_PRESET } from './demoPreset.constants'
import { DEFAULT_SETTINGS, previewParametersOf, validateSettings } from './processing/types'

describe('demo preset', () => {
  it('is a valid, frozen look that differs from the defaults in cell, font and colour only', () => {
    expect(() => validateSettings(DEMO_PRESET.settings)).not.toThrow()
    expect(Object.isFrozen(DEMO_PRESET)).toBe(true)
    expect(Object.isFrozen(DEMO_PRESET.settings)).toBe(true)
    expect(DEMO_PRESET.settings).toEqual({
      ...DEFAULT_SETTINGS,
      cellSize: 5,
      fontSize: 8,
      colorMode: 'source',
    })
    expect(DEMO_PRESET.settings.mode).toBe('binary')
    expect(previewParametersOf(DEMO_PRESET.settings).sampling).toBe('classic')
  })

  it('divides the 720 by 480 picture into whole cells', () => {
    expect(720 % DEMO_PRESET.settings.cellSize).toBe(0)
    expect(480 % DEMO_PRESET.settings.cellSize).toBe(0)
  })
})
