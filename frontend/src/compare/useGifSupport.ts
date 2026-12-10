import { useEffect, useState } from 'react'
import { detectGifDecoding } from './gifTrack'

/** `canvas` decodes frames for synced playback; `image` falls back to plain unsynced images. */
export type GifSupport = 'checking' | 'canvas' | 'image'

export function useGifSupport(): GifSupport {
  const [support, setSupport] = useState<GifSupport>('checking')
  useEffect(() => {
    let active = true
    void detectGifDecoding().then((supported) => {
      if (active) setSupport(supported ? 'canvas' : 'image')
    })
    return () => {
      active = false
    }
  }, [])
  return support
}
