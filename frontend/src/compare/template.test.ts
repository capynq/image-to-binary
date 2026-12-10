import { describe, expect, it } from 'vitest'
import { fillTemplate } from './template'

describe('fillTemplate', () => {
  it('fills every named placeholder', () => {
    expect(fillTemplate('Frame {frame} of {count}', { frame: 3, count: 60 })).toBe('Frame 3 of 60')
  })

  it('keeps unknown placeholders and repeated ones', () => {
    expect(fillTemplate('{a} and {a}, {b}', { a: 'x' })).toBe('x and x, {b}')
  })
})
