import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  assertCode,
  bytes,
  gradient,
  ImageSession,
  JobStage,
  loadReference,
  MAX_SAFE,
} from './support.mjs';

const reference = await loadReference();
const shaded = reference.animations.find((entry) => entry.name === 'shaded_gif');

const SIZE = 8;
const PALETTE = [
  [124, 124, 124],
  [132, 132, 132],
  [0, 0, 0],
  [255, 255, 255],
];
const FLICKER = [0, 1, 0, 1];

/** Hand-written GIF whose frames are uniform palette shades; one grid cell, so one glyph per frame. */
function flickerGif(frames) {
  const out = [...Buffer.from('GIF89a'), SIZE, 0, SIZE, 0, 0xf1, 0, 0, ...PALETTE.flat()];
  out.push(0x21, 0xff, 11, ...Buffer.from('NETSCAPE2.0'), 3, 1, 0, 0, 0);
  for (const index of frames) {
    out.push(0x21, 0xf9, 4, 0, 10, 0, 0, 0);
    out.push(0x2c, 0, 0, 0, 0, SIZE, 0, SIZE, 0, 0);
    const codes = [];
    for (let pair = 0; pair < (SIZE * SIZE) / 2; pair += 1) codes.push(4, index, index);
    codes.push(5);
    const packed = [];
    let buffer = 0;
    let used = 0;
    for (const code of codes) {
      buffer |= code << used;
      used += 3;
      while (used >= 8) {
        packed.push(buffer & 0xff);
        buffer >>= 8;
        used -= 8;
      }
    }
    if (used > 0) packed.push(buffer & 0xff);
    out.push(2, packed.length, ...packed, 0);
  }
  out.push(0x3b);
  return new Uint8Array(out);
}

function start(session, generation, frame, steadiness, smoothing) {
  const trailing = steadiness === undefined && smoothing === undefined && frame === undefined ? [] : [frame, steadiness, smoothing];
  return session.startPreview(generation, 5, 10, 128, 'classic', undefined, undefined, undefined, undefined, undefined, undefined, undefined, ...trailing);
}

function run(session, generation) {
  while (session.stage() !== JobStage.Ready) session.advance(generation, MAX_SAFE);
}

function previewOf(session, generation, frame, steadiness, smoothing) {
  start(session, generation, frame, steadiness, smoothing);
  run(session, generation);
  const rendered = session.finish(generation);
  const pixels = rendered.takePixels();
  rendered.free();
  return Buffer.from(pixels);
}

function gifOf(session, generation, steadiness) {
  session.startExport(generation, 5, 10, 128, 'classic', undefined, undefined, undefined, undefined, undefined, undefined, undefined, 'gif', 0, steadiness);
  run(session, generation);
  return Buffer.concat(session.finishExport(generation).map((chunk) => Buffer.from(chunk)));
}

test('omitting steadiness, passing undefined, null or 0 all keep every frame as before', () => {
  const session = ImageSession.fromEncoded(bytes(shaded.bytes));
  let generation = 0;
  for (const frame of [2, 0, 1]) {
    const expected = previewOf(session, generation, frame);
    generation += 1;
    for (const steadiness of [undefined, null, 0]) {
      assert.equal(Buffer.compare(previewOf(session, generation, frame, steadiness), expected), 0, `frame ${frame} ${steadiness}`);
      generation += 1;
    }
  }
  session.dispose();
});

test('a steadiness the frames never stay inside releases every cell', () => {
  const session = ImageSession.fromEncoded(bytes(shaded.bytes));
  let generation = 0;
  for (const frame of [2, 1, 0]) {
    const plain = previewOf(session, generation, frame);
    const steady = previewOf(session, generation + 1, frame, 64);
    generation += 2;
    assert.equal(Buffer.compare(plain, steady), 0, `frame ${frame}`);
  }
  session.dispose();
});

test('a flicker inside the band is held, one outside it is released', () => {
  const session = ImageSession.fromEncoded(flickerGif(FLICKER));
  assert.equal(session.frameCount, FLICKER.length);
  const plain = FLICKER.map((_, frame) => previewOf(session, frame, frame));
  assert.notEqual(Buffer.compare(plain[0], plain[1]), 0, 'the unfiltered frames flicker');
  let generation = FLICKER.length;
  for (const frame of [3, 1, 2, 0]) {
    const held = previewOf(session, generation, frame, 16);
    generation += 1;
    assert.equal(Buffer.compare(held, plain[0]), 0, `frame ${frame} stays at frame 0`);
  }
  for (const frame of [0, 1, 2, 3]) {
    const released = previewOf(session, generation, frame, 4);
    generation += 1;
    assert.equal(Buffer.compare(released, plain[frame]), 0, `frame ${frame} is released`);
  }
  session.dispose();
});

test('an animation job reports frame progress while its track builds', () => {
  const session = ImageSession.fromEncoded(flickerGif(FLICKER));
  assert.equal(start(session, 0, 3, 16), JobStage.Sampling);
  assert.equal(session.progressTotal(), FLICKER.length);
  assert.equal(session.progressCompleted(), 0);
  assert.equal(session.advance(0, 1), JobStage.Sampling);
  assert.equal(session.progressCompleted(), 1);
  assert.equal(session.advance(0, 2), JobStage.Sampling);
  assert.equal(session.progressCompleted(), 3);
  run(session, 0);
  session.finish(0).free();
  assert.equal(start(session, 1, 2, 16), JobStage.Preview);
  session.cancel(1);
  session.dispose();
});

test('a GIF export through the filter completes the track and is deterministic', () => {
  const first = ImageSession.fromEncoded(flickerGif(FLICKER));
  assert.equal(
    first.startExport(0, 5, 10, 128, 'classic', undefined, undefined, undefined, undefined, undefined, undefined, undefined, 'gif', 0, 16),
    JobStage.Sampling,
  );
  assert.deepEqual(first.drainExport(0), []);
  first.cancel(0);
  const steady = gifOf(first, 1, 16);
  const second = ImageSession.fromEncoded(flickerGif(FLICKER));
  assert.equal(Buffer.compare(steady, gifOf(second, 0, 16)), 0);
  assert.notEqual(Buffer.compare(steady, gifOf(second, 1, undefined)), 0);
  first.dispose();
  second.dispose();
});

test('steadiness is validated with the shared argument errors', () => {
  const session = ImageSession.fromEncoded(flickerGif(FLICKER));
  for (const value of [65, 255, 1000]) {
    assertCode(() => start(session, 0, 0, value), 'invalid_settings', `steadiness ${value}`);
  }
  for (const value of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '12', true]) {
    assertCode(() => start(session, 0, 0, value), 'invalid_argument', `steadiness ${value}`);
  }
  assert.equal(session.stage(), JobStage.Idle, 'failed starts leave the session idle');
  assertCode(
    () => session.startExport(0, 5, 10, 128, 'classic', undefined, undefined, undefined, undefined, undefined, undefined, undefined, 'png', 0, 65),
    'invalid_settings',
    'export steadiness',
  );
  assert.equal(start(session, 0, 0, 64), JobStage.Sampling);
  session.dispose();
});

test('a still source ignores steadiness', () => {
  const session = ImageSession.fromRgba(30, 30, gradient(30, 30));
  const plain = previewOf(session, 0, undefined, undefined);
  const steady = previewOf(session, 1, 0, 64);
  assert.equal(Buffer.compare(plain, steady), 0);
  session.dispose();
});

test('smoothing eases the flicker and is validated after steadiness', () => {
  const session = ImageSession.fromEncoded(flickerGif(FLICKER));
  const plain = FLICKER.map((_, frame) => previewOf(session, frame, frame));
  let generation = FLICKER.length;
  for (const smoothing of [undefined, null, 0]) {
    const same = previewOf(session, generation, 3, undefined, smoothing);
    generation += 1;
    assert.equal(Buffer.compare(same, plain[3]), 0, `smoothing ${smoothing}`);
  }
  for (const frame of [3, 1, 0]) {
    const eased = previewOf(session, generation, frame, 0, 90);
    generation += 1;
    assert.equal(Buffer.compare(eased, plain[0]), 0, `frame ${frame} stays at frame 0 under heavy smoothing`);
  }
  for (const frame of [1, 3]) {
    const barely = previewOf(session, generation, frame, undefined, 10);
    generation += 1;
    assert.equal(Buffer.compare(barely, plain[frame]), 0, `frame ${frame} is released under light smoothing`);
  }
  assert.equal(start(session, generation, 0, 12, 40), JobStage.Sampling);
  assert.equal(session.progressTotal(), FLICKER.length);
  for (const value of [91, 255, 1000]) {
    assertCode(() => start(session, generation + 1, 0, undefined, value), 'invalid_settings', `smoothing ${value}`);
  }
  for (const value of [-1, 1.5, Number.NaN, '40', true]) {
    assertCode(() => start(session, generation + 1, 0, undefined, value), 'invalid_argument', `smoothing ${value}`);
  }
  assertCode(() => start(session, generation + 1, 0, 65, 91), 'invalid_settings', 'steadiness is checked first');
  assertCode(
    () => session.startExport(generation + 1, 5, 10, 128, 'classic', undefined, undefined, undefined, undefined, undefined, undefined, undefined, 'png', 0, 0, 91),
    'invalid_settings',
    'export smoothing',
  );
  session.dispose();
});
