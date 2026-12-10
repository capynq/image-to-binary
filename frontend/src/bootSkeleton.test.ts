import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { THEME_CHOICE_KEY } from './appearance'
import en from './locales/en.json'

const here = dirname(fileURLToPath(import.meta.url))
const read = (path: string) => readFileSync(resolve(here, path), 'utf8')

const PAGES = [
  { name: 'studio', html: read('../index.html'), css: read('./styles.css') },
  { name: 'comparison', html: read('../compare.html'), css: read('./compare/compare.css') },
] as const

function between(text: string, start: string, end: string): string {
  const from = text.indexOf(start)
  const to = text.indexOf(end, from + start.length)
  if (from < 0 || to < 0) throw new Error(`missing ${start} … ${end}`)
  return text.slice(from + start.length, to)
}

function customProperties(css: string): string[] {
  return [...css.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map(
    ([, name = '', value = '']) => `${name}: ${value.replace(/\s+/g, ' ').trim()}`,
  )
}

function runHeadScript(
  stored: string | null | Error,
  shell: { readonly isTauri?: unknown } = {},
): Record<string, string> {
  const script = between(PAGES[0].html, '<script>', '</script>')
  const dataset: Record<string, string> = {}
  const storage = {
    getItem(key: string) {
      if (stored instanceof Error) throw stored
      return key === THEME_CHOICE_KEY ? stored : null
    },
  }
  const run = new Function('localStorage', 'document', 'globalThis', script) as (
    storage: unknown,
    document: unknown,
    shell: unknown,
  ) => void
  run(storage, { documentElement: { dataset } }, shell)
  return dataset
}

function runThemeScript(stored: string | null | Error): string | undefined {
  return runHeadScript(stored)['theme']
}

function visibleText(html: string): string {
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

describe('static first-paint skeletons', () => {
  for (const page of PAGES) {
    const style = between(page.html, '<style>', '</style>')
    const root = between(page.html, '<div id="root">', '<script type="module"')

    it(`${page.name}: declares every token with the same value as its page stylesheet`, () => {
      const source = new Set(customProperties(page.css))
      const copied = customProperties(style)
      expect(copied.length).toBeGreaterThan(0)
      expect(copied.filter((declaration) => !source.has(declaration))).toEqual([])
    })

    it(`${page.name}: keeps a status for assistive tech and hides the decorative skeleton`, () => {
      expect(root).toMatch(
        /<p class="boot-status" role="status" aria-live="polite">Loading [^<]+…<\/p>/,
      )
      expect(root).toContain('<div class="boot" aria-hidden="true">')
    })

    it(`${page.name}: uses only boot classes and no inline style attributes`, () => {
      const classes = [...root.matchAll(/class="([^"]*)"/g)].flatMap(([, list = '']) =>
        list.split(/\s+/),
      )
      expect(classes.length).toBeGreaterThan(0)
      expect(classes.filter((name) => !name.startsWith('boot'))).toEqual([])
      expect(root).not.toMatch(/\sstyle=/)
    })

    it(`${page.name}: stops the skeleton pulse for reduced motion`, () => {
      expect(style).toMatch(
        /@media \(prefers-reduced-motion: reduce\) \{\s*\.boot-bone \{\s*animation: none;/,
      )
    })
  }

  it('studio: applies only an explicit stored theme before first paint', () => {
    expect(runThemeScript('light')).toBe('light')
    expect(runThemeScript('dark')).toBe('dark')
    expect(runThemeScript('system')).toBeUndefined()
    expect(runThemeScript('sepia')).toBeUndefined()
    expect(runThemeScript(null)).toBeUndefined()
    expect(runThemeScript(new Error('storage blocked'))).toBeUndefined()
  })

  it('studio: marks the desktop shell before first paint so the web-only link stays hidden', () => {
    expect(runHeadScript(null, { isTauri: true })['shell']).toBe('native')
    expect(runHeadScript(new Error('storage blocked'), { isTauri: true })['shell']).toBe('native')
    expect(runHeadScript(null)['shell']).toBeUndefined()
    expect(runHeadScript(null, { isTauri: 'yes' })['shell']).toBeUndefined()
    const style = between(PAGES[0].html, '<style>', '</style>')
    expect(style).toMatch(/:root\[data-shell='native'\] \.boot-link \{\s*display: none;/)
  })

  it('studio: draws the copy the empty studio mounts with', () => {
    const text = visibleText(between(PAGES[0].html, '<div id="root">', '<script type="module"'))
    const { header, canvas, inspector } = en.studio
    for (const copy of [header.compareLink, header.open, header.loadDemo, header.reset]) {
      expect(text).toContain(copy)
    }
    expect(text).toContain(canvas.emptyHeading)
    for (const section of [inspector.sections.style, inspector.sections.size]) {
      expect(text).toContain(section)
    }
    expect(text).toContain(inspector.sections.colour)
    expect(text).toContain(inspector.sections.export)
    for (const label of Object.values(en.studio.renderMode.labels)) expect(text).toContain(label)
    const { renderMode, size, colour } = en.studio
    for (const ends of [
      renderMode.thresholdEnds.plain,
      size.cellSizeEnds,
      size.fontSizeEnds,
      colour.contrastEnds,
    ]) {
      expect(text).toContain(ends.start)
      expect(text).toContain(ends.end)
    }
    expect(text).not.toContain('Artifact workspace')
    expect(text).not.toContain(canvas.localNote)
  })

  it('studio: switches to one column at the same width as the stylesheet, with no footer', () => {
    const style = between(PAGES[0].html, '<style>', '</style>')
    const root = between(PAGES[0].html, '<div id="root">', '<script type="module"')
    for (const source of [style, PAGES[0].css]) {
      expect(source).toContain('@media (max-width: 859px)')
      expect(source).toContain('@media (max-width: 599px)')
      expect(source).not.toContain('@media (max-width: 1199px)')
    }
    expect(root).not.toContain('boot-footer')
    expect(style).toMatch(/\.boot \{[^}]*grid-template-rows: auto minmax\(0, 1fr\);/)
    expect(PAGES[0].css).toMatch(/\.app-shell \{[^}]*grid-template-rows: auto minmax\(0, 1fr\);/)
  })

  it('comparison: draws the hero instruction the page mounts with', () => {
    const text = visibleText(between(PAGES[1].html, '<div id="root">', '<script type="module"'))
    expect(text).toContain(en.compare.hero.follow)
  })

  it('comparison: has no theme script, because the page follows the system scheme only', () => {
    expect(PAGES[1].html).not.toContain('<script>')
    expect(PAGES[1].css).not.toContain('data-theme')
  })
})
