import { SHORT_DELAY_FALLBACK_MS, SHORT_DELAY_MAX_MS } from './compare.constants'

export interface Timeline {
  /** Display time of each frame in milliseconds; every entry is positive. */
  readonly durations: ReadonlyArray<number>
  /** Start time of each frame; `starts[0]` is 0. */
  readonly starts: ReadonlyArray<number>
  readonly total: number
}

/** Converts a decoded frame duration in microseconds to the time a browser would show it. */
export function frameDurationMs(durationUs: number | null): number {
  if (durationUs === null || !Number.isFinite(durationUs)) return SHORT_DELAY_FALLBACK_MS
  const ms = durationUs / 1000
  return ms <= SHORT_DELAY_MAX_MS ? SHORT_DELAY_FALLBACK_MS : ms
}

/** Builds a looping timeline; returns null when there are no frames. */
export function buildTimeline(durationsMs: ReadonlyArray<number>): Timeline | null {
  if (durationsMs.length === 0) return null
  const durations = durationsMs.map((ms) =>
    Number.isFinite(ms) && ms > SHORT_DELAY_MAX_MS ? ms : SHORT_DELAY_FALLBACK_MS,
  )
  const starts: number[] = []
  let total = 0
  for (const duration of durations) {
    starts.push(total)
    total += duration
  }
  return { durations, starts, total }
}

export function wrapTime(timeMs: number, total: number): number {
  if (!Number.isFinite(timeMs) || total <= 0) return 0
  const wrapped = timeMs % total
  return wrapped < 0 ? wrapped + total : wrapped
}

/** The frame shown at `timeMs`, which wraps around the loop. */
export function frameAt(timeline: Timeline, timeMs: number): number {
  const time = wrapTime(timeMs, timeline.total)
  let low = 0
  let high = timeline.starts.length - 1
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if ((timeline.starts[middle] ?? Infinity) <= time) low = middle
    else high = middle - 1
  }
  return low
}

export function frameStart(timeline: Timeline, frame: number): number {
  const last = timeline.starts.length - 1
  const index = Number.isFinite(frame) ? Math.min(Math.max(0, Math.trunc(frame)), last) : 0
  return timeline.starts[index] ?? 0
}

/**
 * Maps the shared clock's frame onto a track with its own frame count. Equal counts map one to
 * one; otherwise the frame keeps its relative position in the loop.
 */
export function trackFrame(frame: number, clockFrames: number, trackFrames: number): number {
  if (trackFrames <= 1 || clockFrames <= 0 || !Number.isFinite(frame)) return 0
  const clamped = Math.min(Math.max(0, Math.trunc(frame)), clockFrames - 1)
  if (clockFrames === trackFrames) return clamped
  return Math.min(trackFrames - 1, Math.floor((clamped * trackFrames) / clockFrames))
}
