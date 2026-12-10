import { MAX_TICK_MS } from './compare.constants'
import { buildTimeline, frameAt, frameStart, wrapTime } from './timeline'
import type { Timeline } from './timeline'

export interface FrameScheduler {
  request(callback: (now: number) => void): number
  cancel(handle: number): void
}

/** Any value that names why playback must not advance; strings or per-owner objects. */
export type HoldReason = string | object

/**
 * One shared playback position for every view on the page. Time advances only while playing,
 * a timeline with more than one frame is known, and no hold is active, so a hidden tab or a
 * view that is still decoding never lets the others run ahead. Listeners run when the shown
 * frame, the frame count or the play state changes.
 */
export interface PlaybackClock {
  subscribe(listener: () => void): () => void
  getFrame(): number
  getFrameCount(): number
  isPlaying(): boolean
  /** Adopts the first timeline offered; later offers keep that loop so every view stays aligned. */
  offerTimeline(durationsMs: ReadonlyArray<number>): void
  hold(reason: HoldReason): void
  release(reason: HoldReason): void
  play(): void
  pause(): void
  /** Shows `frame`, clamped to the timeline, and pauses. */
  seekFrame(frame: number): void
}

export function createPlaybackClock(scheduler: FrameScheduler, playing: boolean): PlaybackClock {
  const listeners = new Set<() => void>()
  const holds = new Set<HoldReason>()
  let timeline: Timeline | null = null
  let wantsPlay = playing
  let timeMs = 0
  let frame = 0
  let handle: number | null = null
  let last: number | null = null

  const notify = () => {
    for (const listener of [...listeners]) listener()
  }

  const running = (): boolean =>
    wantsPlay && holds.size === 0 && timeline !== null && timeline.durations.length > 1

  const tick = (now: number) => {
    handle = null
    if (!running() || timeline === null) return
    if (last !== null) {
      const elapsed = Math.min(MAX_TICK_MS, Math.max(0, now - last))
      timeMs = wrapTime(timeMs + elapsed, timeline.total)
    }
    last = now
    const next = frameAt(timeline, timeMs)
    handle = scheduler.request(tick)
    if (next !== frame) {
      frame = next
      notify()
    }
  }

  const sync = () => {
    if (running()) {
      if (handle === null) {
        last = null
        handle = scheduler.request(tick)
      }
    } else if (handle !== null) {
      scheduler.cancel(handle)
      handle = null
      last = null
    }
  }

  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getFrame: () => frame,
    getFrameCount: () => timeline?.durations.length ?? 0,
    isPlaying: () => wantsPlay,
    offerTimeline(durationsMs) {
      if (timeline !== null) return
      const offered = buildTimeline(durationsMs)
      if (offered === null) return
      timeline = offered
      timeMs = frameStart(offered, frame)
      frame = frameAt(offered, timeMs)
      sync()
      notify()
    },
    hold(reason) {
      holds.add(reason)
      sync()
    },
    release(reason) {
      holds.delete(reason)
      sync()
    },
    play() {
      if (wantsPlay) return
      wantsPlay = true
      sync()
      notify()
    },
    pause() {
      if (!wantsPlay) return
      wantsPlay = false
      sync()
      notify()
    },
    seekFrame(next) {
      wantsPlay = false
      if (timeline !== null) {
        timeMs = frameStart(timeline, next)
        frame = frameAt(timeline, timeMs)
      }
      sync()
      notify()
    },
  }
}
