import en from './en.json'

/** The studio's user-facing copy in English; its shape is checked against the locale file. */
export type StudioCopy = typeof en.studio

export const studioCopy: StudioCopy = en.studio
