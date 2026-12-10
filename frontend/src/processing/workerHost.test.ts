import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_BACKGROUND,
  DEFAULT_FOREGROUND,
  DEFAULT_RAMP,
  MAX_ENCODED_BYTES,
  eventData,
} from './protocol'
import type { TaskYielder } from './taskYield'
import { FakeEngine, PARAMS, portEndpoint, until } from './testKit'
import { createWorkerHost } from './workerHost'
import type { WorkerHostOptions } from './workerHost'

interface RawHost {
  readonly replies: unknown[]
  send(message: Record<string, unknown>, transfer?: Transferable[]): void
  close(): void
}

const open: RawHost[] = []

afterEach(() => {
  for (const raw of open.splice(0)) raw.close()
})

function openHost(
  engine: FakeEngine,
  loadEngine: () => Promise<FakeEngine> = () => Promise.resolve(engine),
  options: WorkerHostOptions = {},
): RawHost {
  const channel = new MessageChannel()
  const host = createWorkerHost(portEndpoint(channel.port1), loadEngine, options)
  const replies: unknown[] = []
  channel.port2.addEventListener('message', (event) => {
    replies.push(eventData(event))
  })
  channel.port2.start()
  const raw: RawHost = {
    replies,
    send: (message, transfer = []) => channel.port2.postMessage(message, transfer),
    close: () => {
      host.dispose()
      channel.port1.close()
      channel.port2.close()
    },
  }
  open.push(raw)
  return raw
}

function sendImport(raw: RawHost, requestId: number): void {
  const pixels = new ArrayBuffer(8)
  raw.send(
    { type: 'import', requestId, operationId: requestId, name: 'n', width: 2, height: 1, pixels },
    [pixels],
  )
}

function sendPreview(raw: RawHost, requestId: number, sourceId: number): void {
  raw.send({
    type: 'preview',
    requestId,
    operationId: requestId,
    sourceId,
    parameters: {
      cellSize: 12,
      fontSize: 16,
      threshold: 128,
      sampling: 'classic',
      mode: 'binary',
      ramp: DEFAULT_RAMP,
      foreground: '#00ff00',
      background: '#000000',
      colorMode: 'monochrome',
      contrast: 0,
      invert: false,
      steadiness: 12,
      smoothing: 0,
    },
  })
}

function sendImportEncoded(
  raw: RawHost,
  requestId: number,
  name = 'photo.png',
  bytes: ArrayBuffer = new ArrayBuffer(16),
): void {
  raw.send({ type: 'importEncoded', requestId, operationId: requestId, name, bytes }, [bytes])
}

function sendOriginal(raw: RawHost, requestId: number, sourceId: number): void {
  raw.send({ type: 'originalPreview', requestId, operationId: requestId, sourceId })
}

interface Gate {
  armed: boolean
  readonly create: () => TaskYielder
  waiting(): number
  releaseAll(): void
}

function createGate(): Gate {
  const pending: Array<() => void> = []
  const gate: Gate = {
    armed: false,
    create: (): TaskYielder => ({
      yield: () =>
        gate.armed
          ? new Promise<void>((resolve) => {
              pending.push(resolve)
            })
          : Promise.resolve(),
      close: () => gate.releaseAll(),
    }),
    waiting: () => pending.length,
    releaseAll: () => {
      gate.armed = false
      for (const resolve of pending.splice(0)) resolve()
    },
  }
  return gate
}

async function awaitReplies(raw: RawHost, count: number): Promise<void> {
  await until(() => raw.replies.length >= count, `${count} replies`)
}

async function roundTrip(raw: RawHost, send: () => void): Promise<void> {
  const expected = raw.replies.length + 1
  send()
  await awaitReplies(raw, expected)
}

describe('worker host request id ordering', () => {
  it('rejects a replayed import id after completion without creating a session', async () => {
    const engine = new FakeEngine()
    const raw = openHost(engine)
    sendImport(raw, 1)
    await awaitReplies(raw, 1)
    expect(raw.replies[0]).toMatchObject({ type: 'imported', sourceId: 1 })
    sendImport(raw, 1)
    await awaitReplies(raw, 2)
    expect(raw.replies[1]).toMatchObject({ type: 'fatal' })
    expect(engine.sessions).toHaveLength(1)
  })

  it('rejects a lower import id without creating a session', async () => {
    const engine = new FakeEngine()
    const raw = openHost(engine)
    sendImport(raw, 5)
    await awaitReplies(raw, 1)
    sendImport(raw, 3)
    await awaitReplies(raw, 2)
    expect(raw.replies[1]).toMatchObject({ type: 'fatal' })
    expect(engine.sessions).toHaveLength(1)
  })

  it('rejects a replayed preview id without starting more work', async () => {
    const engine = new FakeEngine()
    const raw = openHost(engine)
    await roundTrip(raw, () => sendImport(raw, 1))
    expect(raw.replies[0]).toMatchObject({ type: 'imported', requestId: 1 })
    await roundTrip(raw, () => sendPreview(raw, 2, 1))
    expect(raw.replies[1]).toMatchObject({ type: 'previewed', requestId: 2 })
    await roundTrip(raw, () => sendPreview(raw, 2, 1))
    expect(raw.replies[2]).toMatchObject({ type: 'fatal' })
    expect(engine.log.filter((entry) => entry.startsWith('start:'))).toEqual(['start:1'])
    expect(engine.frames).toHaveLength(1)
  })

  it('allows gaps left by replaced pending jobs', async () => {
    const engine = new FakeEngine()
    const raw = openHost(engine)
    await roundTrip(raw, () => sendImport(raw, 1))
    await roundTrip(raw, () => sendImport(raw, 4))
    await roundTrip(raw, () => sendPreview(raw, 9, 2))
    expect(raw.replies[0]).toMatchObject({ type: 'imported', requestId: 1, sourceId: 1 })
    expect(raw.replies[1]).toMatchObject({ type: 'imported', requestId: 4, sourceId: 2 })
    expect(raw.replies[2]).toMatchObject({ type: 'previewed', requestId: 9 })
    expect(engine.sessions).toHaveLength(2)
  })

  it('rejects a busy request without consuming its id', async () => {
    const engine = new FakeEngine()
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const raw = openHost(engine, async () => {
      await gate
      return engine
    })
    sendImport(raw, 1)
    await roundTrip(raw, () => sendImport(raw, 5))
    expect(raw.replies[0]).toMatchObject({ type: 'failed', requestId: 5, code: 'busy' })
    expect(engine.sessions).toHaveLength(0)

    release()
    await awaitReplies(raw, 2)
    expect(raw.replies[1]).toMatchObject({ type: 'imported', requestId: 1, sourceId: 1 })
    await roundTrip(raw, () => sendImport(raw, 2))
    expect(raw.replies[2]).toMatchObject({ type: 'imported', requestId: 2, sourceId: 2 })
    expect(raw.replies.some((reply) => (reply as { type?: unknown }).type === 'fatal')).toBe(false)
    expect(engine.sessions).toHaveLength(2)
  })

  it('still rejects a replay of the accepted id while busy', async () => {
    const engine = new FakeEngine()
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const raw = openHost(engine, async () => {
      await gate
      return engine
    })
    sendImport(raw, 3)
    await roundTrip(raw, () => sendImport(raw, 3))
    expect(raw.replies[0]).toMatchObject({ type: 'fatal' })
    release()
    expect(engine.sessions).toHaveLength(0)
  })

  it('does not treat cancel or release as scheduled request ids', async () => {
    const engine = new FakeEngine()
    const raw = openHost(engine)
    sendImport(raw, 1)
    await awaitReplies(raw, 1)
    raw.send({ type: 'cancel', requestId: 1, operationId: 1 })
    raw.send({ type: 'releaseSource', sourceId: 99 })
    sendPreview(raw, 2, 1)
    await awaitReplies(raw, 2)
    expect(raw.replies[1]).toMatchObject({ type: 'previewed', requestId: 2 })
    expect(raw.replies.some((reply) => (reply as { type?: unknown }).type === 'fatal')).toBe(false)
  })
})

describe('worker host encoded import', () => {
  it('rejects invalid input before the engine is called', async () => {
    const engine = new FakeEngine()
    const raw = openHost(engine)
    await roundTrip(raw, () => sendImportEncoded(raw, 1, ''))
    await roundTrip(raw, () => sendImportEncoded(raw, 2, 'x'.repeat(257)))
    await roundTrip(raw, () => sendImportEncoded(raw, 3, 'n', new ArrayBuffer(0)))
    await roundTrip(raw, () =>
      sendImportEncoded(raw, 4, 'n', new ArrayBuffer(MAX_ENCODED_BYTES + 1)),
    )
    expect(raw.replies[0]).toMatchObject({ type: 'failed', requestId: 1, code: 'invalid_argument' })
    expect(raw.replies[1]).toMatchObject({ type: 'failed', requestId: 2, code: 'invalid_argument' })
    expect(raw.replies[2]).toMatchObject({ type: 'failed', requestId: 3, code: 'invalid_argument' })
    expect(raw.replies[3]).toMatchObject({
      type: 'failed',
      requestId: 4,
      code: 'resource_limit_exceeded',
    })
    expect(engine.encodedInputs).toEqual([])
    expect(engine.sessions).toHaveLength(0)
  })

  it('does not decode once the retained source limit is reached', async () => {
    const engine = new FakeEngine()
    const raw = openHost(engine)
    await roundTrip(raw, () => sendImport(raw, 1))
    await roundTrip(raw, () => sendImport(raw, 2))
    await roundTrip(raw, () => sendImportEncoded(raw, 3))
    expect(raw.replies[2]).toMatchObject({
      type: 'failed',
      requestId: 3,
      code: 'resource_limit_exceeded',
    })
    expect(engine.encodedInputs).toEqual([])
  })

  it('replies with the engine-normalized metadata', async () => {
    const engine = new FakeEngine()
    engine.encodedMetadata = { width: 3, height: 5, channels: 4 }
    const raw = openHost(engine)
    await roundTrip(raw, () => sendImportEncoded(raw, 1, 'photo.png', new ArrayBuffer(16)))
    expect(raw.replies[0]).toMatchObject({
      type: 'imported',
      requestId: 1,
      sourceId: 1,
      name: 'photo.png',
      width: 3,
      height: 5,
    })
    expect(engine.encodedInputs).toEqual([16])
    expect(engine.sessions[0]?.freed).toBe(false)
  })

  it.each([
    ['non-RGBA channels', { width: 2, height: 1, channels: 3 }],
    ['zero width', { width: 0, height: 1, channels: 4 }],
    ['fractional height', { width: 2, height: 1.5, channels: 4 }],
    ['over 50MP', { width: 10_000, height: 10_000, channels: 4 }],
  ])('frees the session when the metadata has %s', async (_name, metadata) => {
    const engine = new FakeEngine()
    engine.encodedMetadata = metadata
    const raw = openHost(engine)
    await roundTrip(raw, () => sendImportEncoded(raw, 1))
    expect(raw.replies[0]).toMatchObject({ type: 'failed', requestId: 1, code: 'internal' })
    expect(engine.sessions).toHaveLength(1)
    expect(engine.sessions[0]).toMatchObject({ disposeCalls: 1, freed: true })
    await roundTrip(raw, () => sendPreview(raw, 2, 1))
    expect(raw.replies[1]).toMatchObject({ type: 'failed', code: 'unknown_source' })
  })

  it('frees the new session and publishes nothing when cancelled after the decode yield', async () => {
    const engine = new FakeEngine()
    const gate = createGate()
    engine.onEncodedCreate = () => {
      gate.armed = true
    }
    const raw = openHost(engine, undefined, { createYielder: gate.create })
    sendImportEncoded(raw, 1)
    await until(() => gate.waiting() === 1, 'post-decode yield')
    expect(engine.sessions).toHaveLength(1)
    raw.send({ type: 'cancel', requestId: 1, operationId: 1 })
    await roundTrip(raw, () => sendImportEncoded(raw, 2))
    expect(raw.replies[0]).toMatchObject({ type: 'failed', requestId: 2, code: 'busy' })
    gate.releaseAll()
    await awaitReplies(raw, 2)
    expect(raw.replies[1]).toMatchObject({ type: 'cancelled', requestId: 1 })
    expect(raw.replies.some((reply) => (reply as { type?: unknown }).type === 'imported')).toBe(
      false,
    )
    expect(engine.sessions[0]).toMatchObject({ disposeCalls: 1, freed: true })
    await roundTrip(raw, () => sendPreview(raw, 3, 1))
    expect(raw.replies[2]).toMatchObject({ type: 'failed', code: 'unknown_source' })
  })

  it('preserves the accepted source when a later decode fails', async () => {
    const engine = new FakeEngine()
    const raw = openHost(engine)
    await roundTrip(raw, () => sendImport(raw, 1))
    engine.failNextEncoded = 'decode_failed'
    await roundTrip(raw, () => sendImportEncoded(raw, 2))
    expect(raw.replies[1]).toMatchObject({ type: 'failed', requestId: 2, code: 'decode_failed' })
    expect(engine.sessions).toHaveLength(1)
    expect(engine.sessions[0]).toMatchObject({ disposeCalls: 0, freed: false })
    await roundTrip(raw, () => sendPreview(raw, 3, 1))
    expect(raw.replies[2]).toMatchObject({ type: 'previewed', requestId: 3 })
  })

  it('keeps strict request id ordering for the new request types', async () => {
    const engine = new FakeEngine()
    const raw = openHost(engine)
    await roundTrip(raw, () => sendImportEncoded(raw, 1))
    await roundTrip(raw, () => sendOriginal(raw, 1, 1))
    expect(raw.replies[1]).toMatchObject({ type: 'fatal' })
    expect(engine.log).toEqual([])
  })
})

describe('worker host render modes', () => {
  it('passes the mode and ramp to the engine for previews and exports', async () => {
    const engine = new FakeEngine()
    const raw = openHost(engine)
    await roundTrip(raw, () => sendImport(raw, 1))
    const style = {
      foreground: '#112233',
      background: '#f0e0d0',
      colorMode: 'source',
      contrast: -40,
      invert: true,
      steadiness: 9,
      smoothing: 25,
    }
    const parameters = {
      cellSize: 12,
      fontSize: 16,
      threshold: 128,
      sampling: 'average',
      mode: 'ascii',
      ramp: ' .#@',
      ...style,
    }
    await roundTrip(raw, () =>
      raw.send({ type: 'preview', requestId: 2, operationId: 2, sourceId: 1, parameters }),
    )
    await roundTrip(raw, () =>
      raw.send({
        type: 'export',
        requestId: 3,
        operationId: 3,
        sourceId: 1,
        parameters: { ...parameters, mode: 'contour', ramp: DEFAULT_RAMP },
        outputKind: 'png',
      }),
    )
    expect(engine.starts).toEqual([
      {
        kind: 'preview',
        generation: 1,
        frame: 0,
        cellSize: 12,
        fontSize: 16,
        threshold: 128,
        sampling: 'average',
        mode: 'ascii',
        ramp: ' .#@',
        ...style,
      },
      {
        kind: 'export',
        generation: 2,
        frame: 0,
        cellSize: 12,
        fontSize: 16,
        threshold: 128,
        sampling: 'average',
        mode: 'contour',
        ramp: DEFAULT_RAMP,
        outputKind: 'png',
        ...style,
      },
    ])
  })
})

function isReplyOfType(type: string): (reply: unknown) => boolean {
  return (reply) =>
    typeof reply === 'object' && reply !== null && 'type' in reply && reply.type === type
}

describe('worker host motion settings', () => {
  it('passes steadiness then smoothing straight after the frame, in the WASM argument order', async () => {
    const engine = new FakeEngine()
    engine.animation = { frameCount: 3, frameDelays: [5, 5, 5], loopCount: 0 }
    const raw = openHost(engine)
    await roundTrip(raw, () => sendImportEncoded(raw, 1))
    const session = engine.sessions[0]
    if (session === undefined) throw new Error('no session')
    const startPreview = vi.spyOn(session, 'startPreview')
    const startExport = vi.spyOn(session, 'startExport')
    const parameters = { ...PARAMS, steadiness: 17, smoothing: 35 }
    await roundTrip(raw, () =>
      raw.send({
        type: 'preview',
        requestId: 2,
        operationId: 2,
        sourceId: 1,
        frame: 2,
        parameters,
      }),
    )
    raw.send({
      type: 'export',
      requestId: 3,
      operationId: 3,
      sourceId: 1,
      parameters,
      outputKind: 'gif',
    })
    await until(() => raw.replies.some(isReplyOfType('exported')), 'the export')
    const style = [DEFAULT_RAMP, DEFAULT_FOREGROUND, DEFAULT_BACKGROUND, 'monochrome', 0, false]
    expect(startPreview.mock.calls).toEqual([
      [1, 12, 16, 128, 'classic', 'binary', ...style, 2, 17, 35],
    ])
    expect(startExport.mock.calls).toEqual([
      [2, 12, 16, 128, 'classic', 'binary', ...style, 'gif', 0, 17, 35],
    ])
  })

  it('forwards frame-counted sampling progress, then the encoder unit, as the engine reports them', async () => {
    const engine = new FakeEngine({ steps: 6 })
    engine.animation = { frameCount: 3, frameDelays: [5, 5, 5], loopCount: 0 }
    const raw = openHost(engine)
    await roundTrip(raw, () => sendImportEncoded(raw, 1))
    const session = engine.sessions[0]
    if (session === undefined) throw new Error('no session')
    /* Advances 1 and 2 build the three stable frames; 3 to 6 encode forty rows. */
    vi.spyOn(session, 'progressTotal').mockImplementation(() => (session.advances < 3 ? 3 : 40))
    vi.spyOn(session, 'progressCompleted').mockImplementation(() =>
      session.advances < 3 ? session.advances + 1 : (session.advances - 2) * 10,
    )
    raw.send({
      type: 'export',
      requestId: 2,
      operationId: 2,
      sourceId: 1,
      parameters: { ...PARAMS, steadiness: 12 },
      outputKind: 'gif',
    })
    await until(() => raw.replies.some(isReplyOfType('exported')), 'the export')
    const progress = raw.replies.filter(isReplyOfType('exportProgress')).map((reply) => {
      const { completed, total } = reply as { completed: number; total: number }
      return [completed, total]
    })
    expect(progress).toEqual([
      [2, 3],
      [3, 3],
      [10, 40],
      [20, 40],
      [30, 40],
      [40, 40],
    ])
  })
})

describe('worker host original preview', () => {
  it('drives the original job with bounded advances and a transferred owned frame', async () => {
    const engine = new FakeEngine()
    const raw = openHost(engine)
    await roundTrip(raw, () => sendImport(raw, 1))
    await roundTrip(raw, () => sendOriginal(raw, 2, 1))
    const reply = raw.replies[1] as {
      type: string
      width: number
      height: number
      pixels: ArrayBuffer
    }
    expect(reply).toMatchObject({ type: 'previewed', requestId: 2, width: 2, height: 1 })
    expect(reply.pixels.byteLength).toBe(8)
    expect(engine.log).toEqual(['original:1', 'finish:1'])
    expect(engine.sessions[0]?.budgets).toEqual([131_072, 131_072, 131_072])
    expect(engine.frames).toHaveLength(1)
    expect(engine.frames[0]).toMatchObject({ taken: true, freed: true })
  })

  it('fails an unknown source without starting a job', async () => {
    const engine = new FakeEngine()
    const raw = openHost(engine)
    await roundTrip(raw, () => sendOriginal(raw, 1, 7))
    expect(raw.replies[0]).toMatchObject({ type: 'failed', requestId: 1, code: 'unknown_source' })
    expect(engine.log).toEqual([])
  })

  it('rejects an oversized engine frame and still frees it', async () => {
    const engine = new FakeEngine()
    engine.originalFrameSize = { width: 1601, height: 1 }
    const raw = openHost(engine)
    await roundTrip(raw, () => sendImport(raw, 1))
    await roundTrip(raw, () => sendOriginal(raw, 2, 1))
    expect(raw.replies[1]).toMatchObject({ type: 'failed', requestId: 2, code: 'internal' })
    expect(engine.frames[0]).toMatchObject({ taken: true, freed: true })
  })

  it('publishes no frame when cancelled and keeps the source usable', async () => {
    const engine = new FakeEngine()
    const gate = createGate()
    const raw = openHost(engine, undefined, { createYielder: gate.create })
    await roundTrip(raw, () => sendImport(raw, 1))
    engine.onStart = () => {
      gate.armed = true
      engine.onStart = null
    }
    sendOriginal(raw, 2, 1)
    await until(() => gate.waiting() === 1, 'original advance yield')
    raw.send({ type: 'cancel', requestId: 2, operationId: 2 })
    await roundTrip(raw, () => sendOriginal(raw, 3, 1))
    expect(raw.replies[1]).toMatchObject({ type: 'failed', requestId: 3, code: 'busy' })
    gate.releaseAll()
    await awaitReplies(raw, 3)
    expect(raw.replies[2]).toMatchObject({ type: 'cancelled', requestId: 2 })
    expect(engine.log).toEqual(['original:1', 'cancel:1'])
    expect(engine.frames).toHaveLength(0)
    expect(engine.sessions[0]).toMatchObject({ disposeCalls: 0, freed: false })
    await roundTrip(raw, () => sendOriginal(raw, 3, 1))
    expect(raw.replies[3]).toMatchObject({ type: 'previewed', requestId: 3 })
  })

  it('defers disposal of a released source until the active original job unwinds', async () => {
    const engine = new FakeEngine()
    const gate = createGate()
    const raw = openHost(engine, undefined, { createYielder: gate.create })
    await roundTrip(raw, () => sendImport(raw, 1))
    engine.onStart = () => {
      gate.armed = true
      engine.onStart = null
    }
    sendOriginal(raw, 2, 1)
    await until(() => gate.waiting() === 1, 'original advance yield')
    raw.send({ type: 'releaseSource', sourceId: 1 })
    await roundTrip(raw, () => sendOriginal(raw, 3, 1))
    expect(raw.replies[1]).toMatchObject({ type: 'failed', requestId: 3, code: 'busy' })
    expect(engine.sessions[0]).toMatchObject({ disposeCalls: 0, freed: false })
    gate.releaseAll()
    await awaitReplies(raw, 3)
    expect(raw.replies[2]).toMatchObject({ type: 'cancelled', requestId: 2 })
    expect(engine.frames).toHaveLength(0)
    expect(engine.log).toEqual(['original:1'])
    expect(engine.sessions[0]).toMatchObject({ disposeCalls: 1, freed: true })
  })
})

function replyType(reply: unknown): unknown {
  return typeof reply === 'object' && reply !== null && 'type' in reply ? reply.type : undefined
}

describe('worker host encoded output limit', () => {
  it.each([
    ['text', 'The encoded text exceeds the byte limit.'],
    ['png', 'The encoded PNG exceeds the byte limit.'],
  ] as const)(
    'fails an over-limit %s export with its own message and sends no chunk',
    async (outputKind, message) => {
      const engine = new FakeEngine({ oversizedChunks: true })
      const raw = openHost(engine)
      await roundTrip(raw, () => sendImport(raw, 1))
      raw.send({
        type: 'export',
        requestId: 2,
        operationId: 2,
        sourceId: 1,
        parameters: PARAMS,
        outputKind,
      })
      await until(
        () => raw.replies.some((reply) => replyType(reply) === 'failed'),
        'the over-limit failure',
      )
      expect(raw.replies.at(-1)).toMatchObject({
        type: 'failed',
        requestId: 2,
        code: 'resource_limit_exceeded',
        message,
      })
      expect(raw.replies.some((reply) => replyType(reply) === 'exportChunk')).toBe(false)
    },
  )
})

function sendFramePreview(raw: RawHost, requestId: number, sourceId: number, frame: number): void {
  raw.send({
    type: 'preview',
    requestId,
    operationId: requestId,
    sourceId,
    frame,
    parameters: {
      cellSize: 12,
      fontSize: 16,
      threshold: 128,
      sampling: 'classic',
      mode: 'binary',
      ramp: DEFAULT_RAMP,
      foreground: '#00ff00',
      background: '#000000',
      colorMode: 'monochrome',
      contrast: 0,
      invert: false,
      steadiness: 12,
      smoothing: 0,
    },
  })
}

describe('worker host animation frames', () => {
  it('replies with frame count, delays and loop count for an encoded animation', async () => {
    const engine = new FakeEngine()
    engine.animation = { frameCount: 3, frameDelays: [5, 10, 2], loopCount: Infinity }
    const raw = openHost(engine)
    await roundTrip(raw, () => sendImportEncoded(raw, 1))
    expect(raw.replies[0]).toMatchObject({
      type: 'imported',
      frameCount: 3,
      frameDelays: [5, 10, 2],
      loopCount: Infinity,
    })
  })

  it('replies with still metadata for a raw RGBA import', async () => {
    const engine = new FakeEngine()
    const raw = openHost(engine)
    await roundTrip(raw, () => sendImport(raw, 1))
    expect(raw.replies[0]).toMatchObject({
      type: 'imported',
      frameCount: 1,
      frameDelays: [],
      loopCount: 0,
    })
  })

  it('takes a fresh job generation per start, independent of request ids', async () => {
    const engine = new FakeEngine()
    engine.animation = { frameCount: 3, frameDelays: [10, 10, 10], loopCount: 0 }
    const raw = openHost(engine)
    await roundTrip(raw, () => sendImportEncoded(raw, 1))
    await roundTrip(raw, () => sendFramePreview(raw, 7, 1, 2))
    await roundTrip(raw, () => sendOriginal(raw, 9, 1))
    await roundTrip(raw, () => sendFramePreview(raw, 12, 1, 0))
    expect(engine.log).toEqual([
      'start:1',
      'finish:1',
      'original:2',
      'finish:2',
      'start:3',
      'finish:3',
    ])
    expect(engine.starts.map(({ generation, frame }) => [generation, frame])).toEqual([
      [1, 2],
      [3, 0],
    ])
    expect(raw.replies.slice(1).map((reply) => (reply as { requestId: number }).requestId)).toEqual(
      [7, 9, 12],
    )
  })

  it('fails an out-of-range frame without publishing and keeps the next start valid', async () => {
    const engine = new FakeEngine()
    engine.animation = { frameCount: 2, frameDelays: [10, 10], loopCount: 0 }
    const raw = openHost(engine)
    await roundTrip(raw, () => sendImportEncoded(raw, 1))
    await roundTrip(raw, () => sendFramePreview(raw, 2, 1, 2))
    expect(raw.replies[1]).toMatchObject({
      type: 'failed',
      requestId: 2,
      code: 'invalid_argument',
    })
    expect(engine.frames).toHaveLength(0)
    await roundTrip(raw, () => sendFramePreview(raw, 3, 1, 1))
    expect(raw.replies[2]).toMatchObject({ type: 'previewed', requestId: 3 })
    expect(engine.sessions[0]?.frames).toEqual([1])
  })

  it('cancels a frame mid-animation and starts the next frame on a higher generation', async () => {
    const engine = new FakeEngine()
    engine.animation = { frameCount: 3, frameDelays: [10, 10, 10], loopCount: 0 }
    const gate = createGate()
    const raw = openHost(engine, undefined, { createYielder: gate.create })
    await roundTrip(raw, () => sendImportEncoded(raw, 1))
    engine.onStart = () => {
      gate.armed = true
      engine.onStart = null
    }
    sendFramePreview(raw, 2, 1, 1)
    await until(() => gate.waiting() === 1, 'frame advance yield')
    raw.send({ type: 'cancel', requestId: 2, operationId: 2 })
    await roundTrip(raw, () => sendFramePreview(raw, 3, 1, 2))
    expect(raw.replies[1]).toMatchObject({ type: 'failed', requestId: 3, code: 'busy' })
    gate.releaseAll()
    await awaitReplies(raw, 3)
    expect(raw.replies[2]).toMatchObject({ type: 'cancelled', requestId: 2 })
    expect(engine.log).toEqual(['start:1', 'cancel:1'])
    expect(engine.frames).toHaveLength(0)
    await roundTrip(raw, () => sendFramePreview(raw, 4, 1, 2))
    expect(raw.replies[3]).toMatchObject({ type: 'previewed', requestId: 4 })
    expect(engine.log.filter((entry) => entry.startsWith('start:'))).toEqual(['start:1', 'start:2'])
    expect(engine.sessions[0]?.frames).toEqual([1, 2])
    expect(engine.frames).toHaveLength(1)
  })
})
