import { useSyncExternalStore } from 'react'
import { REDUCED_MOTION_QUERY } from './compare.constants'

function query(): MediaQueryList | null {
  return typeof window.matchMedia === 'function' ? window.matchMedia(REDUCED_MOTION_QUERY) : null
}

function subscribe(listener: () => void): () => void {
  const list = query()
  list?.addEventListener('change', listener)
  return () => list?.removeEventListener('change', listener)
}

function snapshot(): boolean {
  return query()?.matches ?? false
}

/** Follows the system reduced-motion preference live. */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, snapshot, () => false)
}
