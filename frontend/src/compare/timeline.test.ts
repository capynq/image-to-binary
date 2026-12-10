import { describe, expect, it } from 'vitest'
import {
  buildTimeline,
  frameAt,
  frameDurationMs,
  frameStart,
  trackFrame,
  wrapTime,
} from './timeline'
import type { Timeline } from './timeline'

function timeline(durations: number[]): Timeline {
  const built = buildTimeline(durations)
  if (built === null) throw new Error('fixture must have frames')
  return built
}

describe('frameDurationMs', () => {
  it('converts microseconds to milliseconds', () => {
    expect(frameDurationMs(80_000)).toBe(80)
  })

  it('shows missing and very short delays as 100 ms, like browsers do', () => {
    expect(frameDurationMs(null)).toBe(100)
    expect(frameDurationMs(0)).toBe(100)
    expect(frameDurationMs(10_000)).toBe(100)
    expect(frameDurationMs(Number.NaN)).toBe(100)
    expect(frameDurationMs(20_000)).toBe(20)
  })
})

describe('buildTimeline', () => {
  it('returns null without frames', () => {
    expect(buildTimeline([])).toBeNull()
  })

  it('accumulates starts and the loop length', () => {
    expect(timeline([100, 50, 200])).toEqual({
      durations: [100, 50, 200],
      starts: [0, 100, 150],
      total: 350,
    })
  })

  it('replaces invalid durations with the browser fallback', () => {
    expect(timeline([0, -5, Number.POSITIVE_INFINITY]).durations).toEqual([100, 100, 100])
  })
})

describe('frameAt', () => {
  const loop = timeline([100, 50, 200])

  it('finds the frame showing at a time', () => {
    expect(frameAt(loop, 0)).toBe(0)
    expect(frameAt(loop, 99.9)).toBe(0)
    expect(frameAt(loop, 100)).toBe(1)
    expect(frameAt(loop, 149)).toBe(1)
    expect(frameAt(loop, 150)).toBe(2)
    expect(frameAt(loop, 349)).toBe(2)
  })

  it('wraps around the loop in both directions', () => {
    expect(frameAt(loop, 350)).toBe(0)
    expect(frameAt(loop, 460)).toBe(1)
    expect(frameAt(loop, -1)).toBe(2)
  })

  it('handles a single frame', () => {
    expect(frameAt(timeline([40]), 1234)).toBe(0)
  })
})

describe('frameStart and wrapTime', () => {
  const loop = timeline([100, 50, 200])

  it('clamps the frame before reading its start', () => {
    expect(frameStart(loop, 2)).toBe(150)
    expect(frameStart(loop, 99)).toBe(150)
    expect(frameStart(loop, -4)).toBe(0)
    expect(frameStart(loop, Number.NaN)).toBe(0)
  })

  it('wraps time and rejects unusable input', () => {
    expect(wrapTime(700, 350)).toBe(0)
    expect(wrapTime(-50, 350)).toBe(300)
    expect(wrapTime(10, 0)).toBe(0)
    expect(wrapTime(Number.NaN, 350)).toBe(0)
  })
})

describe('trackFrame', () => {
  it('maps one to one when counts match', () => {
    expect(trackFrame(7, 60, 60)).toBe(7)
  })

  it('keeps the relative position when counts differ', () => {
    expect(trackFrame(59, 60, 30)).toBe(29)
    expect(trackFrame(30, 60, 30)).toBe(15)
    expect(trackFrame(14, 15, 60)).toBe(56)
  })

  it('clamps out-of-range frames and empty clocks', () => {
    expect(trackFrame(99, 60, 60)).toBe(59)
    expect(trackFrame(-1, 60, 60)).toBe(0)
    expect(trackFrame(3, 0, 60)).toBe(0)
    expect(trackFrame(3, 60, 1)).toBe(0)
  })
})
