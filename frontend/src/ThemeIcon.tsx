import type { ThemeChoice } from './appearance'
import { THEME_ICON_PATHS, THEME_ICON_VIEW_BOX } from './ThemeIcon.constants'

export interface ThemeIconProps {
  readonly choice: ThemeChoice
}

/** The outline icon of one appearance choice. Decoration only: the choice is named by its label. */
export function ThemeIcon({ choice }: ThemeIconProps) {
  return (
    <svg className="theme-icon" viewBox={THEME_ICON_VIEW_BOX} focusable="false" aria-hidden="true">
      {THEME_ICON_PATHS[choice].map((path) => (
        <path
          key={path}
          d={path}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
    </svg>
  )
}
