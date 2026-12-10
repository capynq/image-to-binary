/*
 * Rebuilds frontend/public/compare/ for /compare.html from the temporal harness output in
 * docs/reports/temporal/ and the original samples in docs/reports/temporal-samples/.
 * Usage: node tools/compare/build-assets.mjs (no dependencies; run the harness first).
 *
 * Page contract: variant `file` and `heatmap` are bare names inside the sample's folder; a sample
 * `file` is a bare name inside sources/, or a site-absolute path the site already serves.
 * Everything is validated before the output folder is replaced. Every sample must carry the
 * frozen `before` render: the current engine cannot regenerate it, so a harness folder without it
 * would silently drop the baseline from the page.
 */
import { access, copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const SHARED_SOURCES = {
  'kitten-knight': '/demo/kitten-knight.gif',
}
const FROZEN_VARIANTS = ['before']

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const HARNESS_DIR = join(ROOT, 'docs', 'reports', 'temporal')
const SAMPLES_DIR = join(ROOT, 'docs', 'reports', 'temporal-samples')
const PUBLIC_DIR = join(ROOT, 'frontend', 'public')
const OUT_DIR = join(PUBLIC_DIR, 'compare')
const SOURCES_DIR = 'sources'
const MANIFEST = 'manifest.json'
const SAFE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/

function fail(message) {
  throw new Error(`build-assets: ${message}`)
}

function safeName(value, what) {
  if (typeof value !== 'string' || !SAFE_NAME.test(value)) fail(`unsafe ${what}: ${value}`)
  return value
}

function inSampleFolder(sampleId, path) {
  const prefix = `${sampleId}/`
  const local =
    typeof path === 'string' && path.startsWith(prefix) ? path.slice(prefix.length) : path
  return safeName(local, 'variant file')
}

async function readSource(path, sample) {
  const bytes = await readFile(path).catch(() => fail(`missing source ${path}`))
  if (bytes.length !== sample.bytes) {
    fail(`${path} has ${bytes.length} bytes, the harness measured ${sample.bytes}`)
  }
  return bytes
}

async function planSample(sample, copies) {
  const id = safeName(sample.id, 'sample id')
  const original = join(SAMPLES_DIR, `${id}.gif`)
  const bytes = await readSource(original, sample)
  const shared = SHARED_SOURCES[id]
  let file = `${id}.gif`
  if (shared === undefined) {
    copies.push([original, join(OUT_DIR, SOURCES_DIR, file)])
  } else {
    const served = await readSource(join(PUBLIC_DIR, ...shared.split('/').filter(Boolean)), sample)
    if (!served.equals(bytes)) fail(`${shared} differs from ${original}`)
    file = shared
  }
  if (!Array.isArray(sample.variants)) fail(`${id} has no variants`)
  for (const frozen of FROZEN_VARIANTS) {
    if (!sample.variants.some((variant) => variant.id === frozen)) {
      fail(
        `${id} lacks the frozen ${frozen} render; restore it from a backup, it cannot be re-rendered`,
      )
    }
  }
  const variants = sample.variants.map((variant) => {
    const gif = inSampleFolder(id, variant.file)
    const heatmap = inSampleFolder(id, variant.heatmap)
    for (const name of [gif, heatmap]) {
      copies.push([join(HARNESS_DIR, id, name), join(OUT_DIR, id, name)])
    }
    return { ...variant, file: gif, heatmap }
  })
  return { ...sample, file, variants }
}

const harness = JSON.parse(await readFile(join(HARNESS_DIR, MANIFEST), 'utf8'))
if (!Array.isArray(harness.samples) || harness.samples.length === 0) fail('no samples')
const copies = []
const samples = []
for (const sample of harness.samples) samples.push(await planSample(sample, copies))
for (const [from] of copies) await access(from).catch(() => fail(`missing ${from}`))

await rm(OUT_DIR, { recursive: true, force: true })
for (const [from, to] of copies) {
  await mkdir(dirname(to), { recursive: true })
  await copyFile(from, to)
}
await writeFile(join(OUT_DIR, MANIFEST), `${JSON.stringify({ samples })}\n`)
for (const sample of samples) {
  console.log(`${sample.id}: ${sample.file} + ${sample.variants.map((v) => v.id).join(', ')}`)
}
