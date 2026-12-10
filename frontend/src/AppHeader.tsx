import type { Ref } from 'react'
import type { ThemeChoice } from './appearance'
import { BRAND_GLYPH } from './brand.constants'
import { studioCopy } from './locales/studioCopy'
import { NewTabLink } from './NewTabLink'
import { ThemeSwitch } from './ThemeSwitch'
import { Button } from './ui'

export interface AppHeaderProps {
  /** Receives the Open image button, the focus target after Reset and after the picker closes. */
  readonly openRef: Ref<HTMLButtonElement>
  readonly resetEnabled: boolean
  /** The comparison page, linked in a new tab, or `null` where there is none. */
  readonly compareHref: string | null
  readonly themeChoice: ThemeChoice
  readonly onOpen: () => void
  readonly onLoadDemo: () => void
  readonly onReset: () => void
  readonly onThemeChange: (choice: ThemeChoice) => void
}

/**
 * One compact row: the brand as plain text and the source actions on the left, the comparison
 * link and the appearance switch on the right. The brand never links away from the open work.
 */
export function AppHeader({
  openRef,
  resetEnabled,
  compareHref,
  themeChoice,
  onOpen,
  onLoadDemo,
  onReset,
  onThemeChange,
}: AppHeaderProps) {
  const copy = studioCopy.header
  return (
    <header className="app-header">
      <div className="header-start">
        <p className="brand">
          <span className="brand-mark" aria-hidden="true">
            {BRAND_GLYPH}
          </span>
          <span>{copy.brand}</span>
        </p>
        <div className="header-actions">
          <Button ref={openRef} variant="primary" onClick={onOpen}>
            {copy.open}
          </Button>
          <Button variant="secondary" onClick={onLoadDemo}>
            {copy.loadDemo}
          </Button>
          <Button variant="quiet" disabled={!resetEnabled} onClick={onReset}>
            {copy.reset}
          </Button>
        </div>
      </div>
      <div className="header-end">
        {compareHref !== null && (
          <NewTabLink className="header-link" href={compareHref}>
            {copy.compareLink}
          </NewTabLink>
        )}
        <ThemeSwitch value={themeChoice} onChange={onThemeChange} />
      </div>
    </header>
  )
}
