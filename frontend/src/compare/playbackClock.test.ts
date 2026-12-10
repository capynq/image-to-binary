import { beforeEach, describe, expect, it } from 'vitest'
import { createPlaybackClock } from './playbackClock'
import type { FrameScheduler, PlaybackClock } from './playbackClock'

interface FakeScheduler extends FrameScheduler {
  readonly pending: Map<number, (now: number) => void>
  now: number
}

function fakeScheduler(): FakeScheduler {
  let next = 1
  const pending = new Map<number, (now: number) => void>()
  return {
    pending,
    now: 0,
    request(callback) {
      const handle = next
      next += 1
      pending.set(handle, callback)
      return handle
    },
    cancel(handle) {
      pending.delete(handle)
    },
  }
}

function advance(scheduler: FakeScheduler, ms: number): void {
  scheduler.now += ms
  const callbacks = [...scheduler.pending.values()]
  scheduler.pending.clear()
  for (const callback of callbacks) callback(scheduler.now)
}

describe('createPlaybackClock', () => {
  let scheduler: FakeScheduler
  let clock: PlaybackClock

  beforeEach(() => {
    scheduler = fakeScheduler()
    clock = createPlaybackClock(scheduler, true)
  })

  it('waits for a timeline before running', () => {
    expect(scheduler.pending.size).toBe(0)
    expect(clock.getFrameCount()).toBe(0)
    clock.offerTimeline([100, 100, 100])
    expect(clock.getFrameCount()).toBe(3)
    expect(scheduler.pending.size).toBe(1)
  })

  it('advances by elapsed time and wraps the loop', () => {
    clock.offerTimeline([100, 100, 100])
    advance(scheduler, 0)
    advance(scheduler, 120)
    expect(clock.getFrame()).toBe(1)
    advance(scheduler, 100)
    expect(clock.getFrame()).toBe(2)
    advance(scheduler, 100)
    expect(clock.getFrame()).toBe(0)
  })

  it('caps one late tick so a stall never skips far ahead', () => {
    clock.offerTimeline([100, 100, 100, 100, 100])
    advance(scheduler, 0)
    advance(scheduler, 5000)
    expect(clock.getFrame()).toBe(2)
  })

  it('keeps the first timeline offered', () => {
    clock.offerTimeline([100, 100])
    clock.offerTimeline([10, 10, 10, 10])
    expect(clock.getFrameCount()).toBe(2)
  })

  it('does not run a single-frame timeline', () => {
    clock.offerTimeline([100])
    expect(scheduler.pending.size).toBe(0)
  })

  it('stops while any hold is active and resumes without a jump', () => {
    clock.offerTimeline([100, 100, 100])
    const decoding = {}
    clock.hold('hidden')
    clock.hold(decoding)
    expect(scheduler.pending.size).toBe(0)
    clock.release('hidden')
    expect(scheduler.pending.size).toBe(0)
    scheduler.now += 10_000
    clock.release(decoding)
    advance(scheduler, 0)
    advance(scheduler, 50)
    expect(clock.getFrame()).toBe(0)
  })

  it('pauses, plays and notifies listeners on state changes only', () => {
    clock.offerTimeline([100, 100, 100])
    let calls = 0
    const unsubscribe = clock.subscribe(() => {
      calls += 1
    })
    clock.pause()
    expect(clock.isPlaying()).toBe(false)
    expect(scheduler.pending.size).toBe(0)
    clock.pause()
    expect(calls).toBe(1)
    clock.play()
    expect(clock.isPlaying()).toBe(true)
    expect(calls).toBe(2)
    advance(scheduler, 0)
    advance(scheduler, 10)
    expect(calls).toBe(2)
    unsubscribe()
    advance(scheduler, 200)
    expect(calls).toBe(2)
  })

  it('seeks to a clamped frame and pauses', () => {
    clock.offerTimeline([100, 100, 100])
    clock.seekFrame(2)
    expect(clock.getFrame()).toBe(2)
    expect(clock.isPlaying()).toBe(false)
    clock.seekFrame(42)
    expect(clock.getFrame()).toBe(2)
    clock.play()
    advance(scheduler, 0)
    advance(scheduler, 100)
    expect(clock.getFrame()).toBe(0)
  })

  it('ignores a seek before any timeline and stays paused', () => {
    const paused = createPlaybackClock(scheduler, false)
    paused.seekFrame(1)
    expect(paused.getFrame()).toBe(0)
    paused.offerTimeline([100, 100, 100])
    expect(paused.getFrame()).toBe(0)
    expect(scheduler.pending.size).toBe(0)
  })
})
