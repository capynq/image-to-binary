import type { ReactNode } from 'react'
import { studioCopy } from './locales/studioCopy'
import { NEW_TAB_CUE, NEW_TAB_REL, NEW_TAB_TARGET } from './studioLinks.constants'

export interface NewTabLinkProps {
  readonly href: string
  readonly className?: string
  readonly children: ReactNode
}

/** A link that opens in a new tab, with a visible cue and the same fact in its accessible name. */
export function NewTabLink({ href, className, children }: NewTabLinkProps) {
  return (
    <a className={className} href={href} target={NEW_TAB_TARGET} rel={NEW_TAB_REL}>
      {children}
      <span className="new-tab-cue" aria-hidden="true">
        {NEW_TAB_CUE}
      </span>
      <span className="visually-hidden"> {studioCopy.newTab}</span>
    </a>
  )
}
