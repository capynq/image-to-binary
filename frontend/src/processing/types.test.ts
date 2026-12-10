import { describe, expect, it } from 'vitest'
import { MAX_SMOOTHING, MAX_STEADINESS } from './bounds'
import { DEFAULT_SMOOTHING, DEFAULT_STEADINESS } from './motion.constants'
import {
  DEFAULT_RAMP,
  INVERT_BOOLEAN_MESSAGE,
  RENDER_MODE_MESSAGE,
  SMOOTHING_INTEGER_MESSAGE,
  SMOOTHING_RANGE_MESSAGE,
  STEADINESS_INTEGER_MESSAGE,
  STEADINESS_RANGE_MESSAGE,
} from './protocol'
import { DEFAULT_SETTINGS, previewParametersOf, sameSettings, validateSettings } from './types'
import type { StudioSettings } from './types'

const base: StudioSettings = {
  cellSize: 12,
  fontSize: 16,
  threshold: 128,
  mode: 'binary',
  ramp: DEFAULT_RAMP,
  foreground: '#00ff00',
  background: '#000000',
  colorMode: 'monochrome',
  contrast: 0,
  invert: false,
  steadiness: 12,
  smoothing: 0,
}

describe('studio settings', () => {
  it('defaults to the classic binary mode with the default ramp', () => {
    expect(DEFAULT_SETTINGS.mode).toBe('binary')
    expect(DEFAULT_SETTINGS.ramp).toBe(DEFAULT_RAMP)
    expect(() => validateSettings(DEFAULT_SETTINGS)).not.toThrow()
  })

  it('accepts ascii and block with a valid ramp', () => {
    expect(() => validateSettings({ ...base, mode: 'ascii', ramp: ' .#@' })).not.toThrow()
    expect(() => validateSettings({ ...base, mode: 'block' })).not.toThrow()
  })

  it('rejects an invalid ramp with its readable message even outside ascii mode', () => {
    expect(() => validateSettings({ ...base, mode: 'ascii', ramp: '' })).toThrow(
      'ramp must contain at least one character',
    )
    expect(() => validateSettings({ ...base, ramp: 'caf\u00e9' })).toThrow(
      'ramp must contain only printable ASCII characters',
    )
  })

  it('rejects an unknown render mode', () => {
    expect(() =>
      validateSettings({ ...base, mode: 'dots' as unknown as StudioSettings['mode'] }),
    ).toThrow('Render mode must be binary, ascii, block or contour.')
    expect(RENDER_MODE_MESSAGE).toBe('Render mode must be binary, ascii, block or contour.')
  })

  it('accepts contour and renders it with average sampling', () => {
    const contour: StudioSettings = { ...base, mode: 'contour' }
    expect(() => validateSettings(contour)).not.toThrow()
    expect(previewParametersOf(contour)).toMatchObject({ mode: 'contour', sampling: 'average' })
  })

  it('keeps the defaults of the style fields unchanged in the default settings', () => {
    expect(DEFAULT_SETTINGS).toMatchObject({
      foreground: '#00ff00',
      background: '#000000',
      colorMode: 'monochrome',
      contrast: 0,
      invert: false,
    })
  })

  it('accepts the style fields at their bounds and in source colour', () => {
    expect(() => validateSettings({ ...base, contrast: -100, invert: true })).not.toThrow()
    expect(() => validateSettings({ ...base, contrast: 100, colorMode: 'source' })).not.toThrow()
    expect(() => validateSettings({ ...base, foreground: '#ABCDEF' })).not.toThrow()
  })

  it.each([
    [{ foreground: '#fff' }, 'foreground must be a #RRGGBB colour'],
    [{ background: 'black' }, 'background must be a #RRGGBB colour'],
    [
      { colorMode: 'color' as unknown as StudioSettings['colorMode'] },
      'colorMode must be "monochrome" or "source"',
    ],
    [{ contrast: 0.25 }, 'contrast must be an integer'],
    [{ contrast: 101 }, 'contrast must be between -100 and 100'],
    [{ contrast: -101 }, 'contrast must be between -100 and 100'],
  ] as const)('rejects %j with its readable message', (override, message) => {
    expect(() => validateSettings({ ...base, ...override })).toThrow(new RangeError(message))
  })

  it('rejects a non-boolean invert', () => {
    expect(() =>
      validateSettings({ ...base, invert: 'yes' as unknown as StudioSettings['invert'] }),
    ).toThrow(INVERT_BOOLEAN_MESSAGE)
  })

  it('keeps the cell, font and threshold messages while reading the shared bounds', () => {
    expect(() => validateSettings({ ...base, cellSize: 4 })).toThrow(
      'Cell size must be an integer from 5 through 30.',
    )
    expect(() => validateSettings({ ...base, fontSize: 31 })).toThrow(
      'Font size must be an integer from 8 through 30.',
    )
    expect(() => validateSettings({ ...base, threshold: 256 })).toThrow(
      'Threshold must be an integer from 0 through 255.',
    )
  })
})

describe('studio motion settings', () => {
  it('defaults to steadiness 12 and no smoothing', () => {
    expect(DEFAULT_STEADINESS).toBe(12)
    expect(DEFAULT_SMOOTHING).toBe(0)
    expect(DEFAULT_SETTINGS).toMatchObject({ steadiness: 12, smoothing: 0 })
  })

  it('accepts both fields at their engine bounds', () => {
    expect(MAX_STEADINESS).toBe(64)
    expect(MAX_SMOOTHING).toBe(90)
    for (const steadiness of [0, 1, 64]) {
      for (const smoothing of [0, 5, 90]) {
        expect(() => validateSettings({ ...base, steadiness, smoothing })).not.toThrow()
      }
    }
  })

  it.each([
    [{ steadiness: 65 }, STEADINESS_RANGE_MESSAGE],
    [{ steadiness: -1 }, STEADINESS_INTEGER_MESSAGE],
    [{ steadiness: 1.5 }, STEADINESS_INTEGER_MESSAGE],
    [{ steadiness: Number.NaN }, STEADINESS_INTEGER_MESSAGE],
    [{ smoothing: 91 }, SMOOTHING_RANGE_MESSAGE],
    [{ smoothing: -5 }, SMOOTHING_INTEGER_MESSAGE],
    [{ smoothing: 2.5 }, SMOOTHING_INTEGER_MESSAGE],
  ] as const)('rejects %j with the engine message', (override, message) => {
    expect(() => validateSettings({ ...base, ...override })).toThrow(new RangeError(message))
  })

  it('reads the same words as the engine', () => {
    expect(STEADINESS_RANGE_MESSAGE).toBe('steadiness must be between 0 and 64')
    expect(SMOOTHING_RANGE_MESSAGE).toBe('smoothing must be between 0 and 90')
    expect(STEADINESS_INTEGER_MESSAGE).toBe('steadiness must be a non-negative safe integer')
    expect(SMOOTHING_INTEGER_MESSAGE).toBe('smoothing must be a non-negative safe integer')
  })

  it('maps both fields into the parameters preview and export share', () => {
    expect(previewParametersOf({ ...base, steadiness: 20, smoothing: 40 })).toMatchObject({
      steadiness: 20,
      smoothing: 40,
    })
  })

  it('counts a motion change as a settings change', () => {
    expect(sameSettings(base, { ...base })).toBe(true)
    expect(sameSettings(base, { ...base, steadiness: base.steadiness + 1 })).toBe(false)
    expect(sameSettings(base, { ...base, smoothing: 5 })).toBe(false)
  })
})
