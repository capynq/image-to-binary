/** Copy and timing of the placeholder shown while the startup demo is opened and rendered. */
export const STARTUP_PREVIEW_COPY = Object.freeze({
  progress: 'Rendering binary art…',
  imageAlt: 'Demo animation, shown while its binary art is rendered',
})

/** Crossfade from the placeholder to the ready view; reduced motion makes it instant in CSS. */
export const STARTUP_PREVIEW_FADE_MS = 320

/** Holds a line in the hidden readout copies, so their rows wrap to the height of the real ones. */
export const STARTUP_PREVIEW_READOUT_FILL = '\u00a0'
