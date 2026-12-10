import { useEffect, useState, useSyncExternalStore } from 'react'
import { createPlaybackClock } from './playbackClock'
import type { FrameScheduler, PlaybackClock } from './playbackClock'
import { useReducedMotion } from './useReducedMotion'

const animationFrames: FrameScheduler = {
  request: (callback) => requestAnimationFrame(callback),
  cancel: (handle) => cancelAnimationFrame(handle),
}

const unmountedHold = {}
const hiddenHold = {}

/**
 * Creates the page's shared clock for the lifetime of the calling component. It starts paused
 * under reduced motion, pauses when that preference turns on, and holds while the tab is hidden
 * or the component is unmounted.
 */
export function usePlaybackClock(): PlaybackClock {
  const reducedMotion = useReducedMotion()
  const [clock] = useState(() => {
    const created = createPlaybackClock(animationFrames, !reducedMotion)
    created.hold(unmountedHold)
    return created
  })

  useEffect(() => {
    clock.release(unmountedHold)
    return () => clock.hold(unmountedHold)
  }, [clock])

  useEffect(() => {
    const follow = () => {
      if (document.hidden) clock.hold(hiddenHold)
      else clock.release(hiddenHold)
    }
    follow()
    document.addEventListener('visibilitychange', follow)
    return () => {
      document.removeEventListener('visibilitychange', follow)
      clock.release(hiddenHold)
    }
  }, [clock])

  useEffect(() => {
    if (reducedMotion) clock.pause()
  }, [clock, reducedMotion])

  return clock
}

export function useClockFrame(clock: PlaybackClock): number {
  return useSyncExternalStore(clock.subscribe, clock.getFrame)
}

export function useClockFrameCount(clock: PlaybackClock): number {
  return useSyncExternalStore(clock.subscribe, clock.getFrameCount)
}

export function useClockPlaying(clock: PlaybackClock): boolean {
  return useSyncExternalStore(clock.subscribe, clock.isPlaying)
}
