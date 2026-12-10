/// <reference types="node" />
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { DEMO_IMAGE_NAME, DEMO_IMAGE_URL } from './demoSource.constants'

/** FNV-1a 64 of the encoded file; the desktop shell embeds the same file and asserts this constant. */
const SHARED_FNV1A64 = '58d35692279be682'
const ENCODED_BYTES = 732_836

function fnv1a64(bytes: Uint8Array): string {
  let hash = 0xcbf29ce484222325n
  for (const byte of bytes) hash = ((hash ^ BigInt(byte)) * 0x100000001b3n) & 0xffffffffffffffffn
  return hash.toString(16).padStart(16, '0')
}

function chunkTypes(png: Uint8Array): string[] {
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
  const types: string[] = []
  for (let offset = 8; offset < png.byteLength; ) {
    types.push(String.fromCharCode(...png.subarray(offset + 4, offset + 8)))
    offset += 12 + view.getUint32(offset)
  }
  return types
}

const PNG = new Uint8Array(readFileSync(new URL('../../public' + DEMO_IMAGE_URL, import.meta.url)))

describe('bundled demo picture', () => {
  it('is the file the desktop shell embeds', () => {
    expect(PNG.byteLength).toBe(ENCODED_BYTES)
    expect(fnv1a64(PNG)).toBe(SHARED_FNV1A64)
  })

  it('is a 720 by 480 PNG without ancillary chunks, so every decoder reads the same pixels', () => {
    const view = new DataView(PNG.buffer, PNG.byteOffset, PNG.byteLength)
    expect([...PNG.subarray(0, 8)]).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
    expect(view.getUint32(16)).toBe(720)
    expect(view.getUint32(20)).toBe(480)
    const types = chunkTypes(PNG)
    expect(types[0]).toBe('IHDR')
    expect(types.at(-1)).toBe('IEND')
    expect(types.filter((type) => type !== 'IDAT')).toEqual(['IHDR', 'IEND'])
  })

  it('is reported under one name in both shells', () => {
    expect(DEMO_IMAGE_NAME).toBe('great-wave.png')
  })
})
