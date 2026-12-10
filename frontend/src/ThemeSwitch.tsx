import { THEME_CHOICES } from './appearance'
import type { ThemeChoice } from './appearance'
import { studioCopy } from './locales/studioCopy'
import { ThemeIcon } from './ThemeIcon'
import { SegmentedChoice } from './ui'

export interface ThemeSwitchProps {
  readonly value: ThemeChoice
  readonly onChange: (choice: ThemeChoice) => void
}

/**
 * The appearance choice as three icon radios. Each radio keeps its word as its accessible name and
 * its tooltip; the icons are decoration and the selected one also carries the shared check cue.
 */
export function ThemeSwitch({ value, onChange }: ThemeSwitchProps) {
  const copy = studioCopy.header
  return (
    <SegmentedChoice
      legend={copy.themeLegend}
      labelsHidden
      className="theme-choice"
      options={THEME_CHOICES.map((choice) => ({
        value: choice,
        label: copy.themes[choice],
        title: copy.themes[choice],
        visual: <ThemeIcon choice={choice} />,
      }))}
      value={value}
      onChange={onChange}
    />
  )
}
