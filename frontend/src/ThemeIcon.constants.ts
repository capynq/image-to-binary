import type { ThemeChoice } from './appearance'

/** View box shared by the appearance icons. */
export const THEME_ICON_VIEW_BOX = '0 0 16 16'

/** Stroked outline paths of each appearance icon: a display, a sun and a crescent moon. */
export const THEME_ICON_PATHS: Readonly<Record<ThemeChoice, readonly string[]>> = Object.freeze({
  system: ['M2.25 3.25h11.5v7.5H2.25z', 'M5.5 13.75h5', 'M8 10.75v3'],
  light: [
    'M8 5.25a2.75 2.75 0 1 1 0 5.5a2.75 2.75 0 1 1 0-5.5z',
    'M8 1.25v1.5M8 13.25v1.5M1.25 8h1.5M13.25 8h1.5',
    'M3.23 3.23l1.06 1.06M11.71 11.71l1.06 1.06M3.23 12.77l1.06-1.06M11.71 4.29l1.06-1.06',
  ],
  dark: ['M13.25 9.75A5.75 5.75 0 0 1 6.25 2.75a5.75 5.75 0 1 0 7 7z'],
})
