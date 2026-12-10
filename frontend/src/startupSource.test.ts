import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, validateSettings } from './processing/types'
import { fetchStartupFile } from './startupSource'
import type { StartupSource } from './startupSource'
import { STARTUP_DEMO } from './startupSource.constants'

const SOURCE: StartupSource = {
  url: '/demo/sample.gif',
  name: 'sample.gif',
  type: 'image/gif',
  width: 400,
  height: 300,
  settings: DEFAULT_SETTINGS,
  view: 'split',
  split: 40,
}

describe('fetchStartupFile', () => {
  it('wraps the fetched bytes in a File with the source name and type', async () => {
    const requested: string[] = []
    const file = await fetchStartupFile(SOURCE, new AbortController().signal, (url) => {
      requested.push(url)
      return Promise.resolve(new Response(new Uint8Array([71, 73, 70])))
    })
    expect(requested).toEqual(['/demo/sample.gif'])
    expect(file?.name).toBe('sample.gif')
    expect(file?.type).toBe('image/gif')
    expect(new Uint8Array(await (file as File).arrayBuffer())).toEqual(new Uint8Array([71, 73, 70]))
  })

  it('resolves null for an unsuccessful response', async () => {
    const file = await fetchStartupFile(SOURCE, new AbortController().signal, () =>
      Promise.resolve(new Response('missing', { status: 404 })),
    )
    expect(file).toBeNull()
  })

  it('resolves null when the request fails or is aborted', async () => {
    const abort = new AbortController()
    abort.abort()
    const file = await fetchStartupFile(SOURCE, abort.signal, (_url, init) =>
      Promise.reject(init.signal.reason),
    )
    expect(file).toBeNull()
  })
})

describe('STARTUP_DEMO', () => {
  it('points at the bundled GIF and opens it in the split view', () => {
    expect(STARTUP_DEMO.url).toBe('/demo/kitten-knight.gif')
    expect(STARTUP_DEMO.view).toBe('split')
  })

  it('changes only its own settings, never the studio defaults', () => {
    expect(STARTUP_DEMO.settings).not.toBe(DEFAULT_SETTINGS)
    expect(DEFAULT_SETTINGS.cellSize).toBe(12)
    expect(DEFAULT_SETTINGS.colorMode).toBe('monochrome')
  })

  it('plays the animated demo with the studio steadiness and no smoothing, as valid settings', () => {
    expect(STARTUP_DEMO.settings).toMatchObject({ steadiness: 12, smoothing: 0 })
    expect(() => validateSettings(STARTUP_DEMO.settings)).not.toThrow()
  })
})
