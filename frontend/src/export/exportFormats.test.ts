import { describe, expect, it } from 'vitest'
import { EXPORT_MIME_TYPES } from '../processing/types'
import { EXPORT_FORMAT_WORDS, EXPORT_FORMATS, exportFormatChoices } from './exportFormats'

describe('exportFormatChoices', () => {
  it('offers PNG and text for a still and adds GIF only for an animation', () => {
    expect(exportFormatChoices(false)).toEqual(['png', 'text'])
    expect(exportFormatChoices(true)).toEqual(['png', 'text', 'gif'])
    expect(EXPORT_FORMATS).toEqual(['png', 'text', 'gif'])
  })

  it('keeps the list order the choice control shows', () => {
    expect(exportFormatChoices(true)).toEqual([...EXPORT_FORMATS])
  })
})

describe('GIF format words and type', () => {
  it('labels GIF as an animated export of every frame', () => {
    expect(EXPORT_FORMAT_WORDS.gif.choice).toBe('Animated GIF')
    expect(EXPORT_FORMAT_WORDS.gif.name).toBe('GIF')
    expect(EXPORT_FORMAT_WORDS.gif.help).toContain('every frame')
  })

  it('leaves the local-processing note to the footer instead of repeating it per format', () => {
    for (const format of EXPORT_FORMATS) {
      expect(EXPORT_FORMAT_WORDS[format].help).not.toMatch(/device|locally/)
    }
  })

  it('uses the image/gif Blob type', () => {
    expect(EXPORT_MIME_TYPES.gif).toBe('image/gif')
  })
})
