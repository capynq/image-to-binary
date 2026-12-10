import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { placeholderSummary } from './placeholderSummary'

const here = dirname(fileURLToPath(import.meta.url))
const skeletonText = readFileSync(resolve(here, '../../compare.html'), 'utf8').replace(/\s+/g, ' ')

describe('placeholderSummary', () => {
  it('reads like a loaded summary against the baseline or of a style on its own', () => {
    expect(placeholderSummary(true)).toBe('vs Before: 20× calmer · 90% smaller')
    expect(placeholderSummary(false)).toBe('113 KB · 0.5% changing')
  })

  it('matches the summary bars of the static skeleton', () => {
    expect(skeletonText).toContain(`>${placeholderSummary(true)}</span`)
    expect(skeletonText).toContain(`>${placeholderSummary(false)}</span`)
  })
})
