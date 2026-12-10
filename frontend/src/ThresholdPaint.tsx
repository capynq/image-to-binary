import { THRESHOLD_MARKS, THRESHOLD_TONES } from './sliderPaints.constants'

export interface ThresholdPaintProps {
  /** Inverted tones run the axis light to dark, so lighter cells fall below the threshold. */
  readonly invert: boolean
}

/**
 * The Threshold track as the toned luminance axis the engine compares: a tone strip over a result
 * band whose two flat sides meet at the thumb. Cells toned below the threshold, left of the cut,
 * become `1`; the rest become `0`. Contrast keeps the order of tones, so the sides stay truthful.
 */
export function ThresholdPaint({ invert }: ThresholdPaintProps) {
  return (
    <span
      className="threshold-paint"
      data-tone={invert ? THRESHOLD_TONES.inverted : THRESHOLD_TONES.plain}
    >
      <span className="threshold-tone" />
      <span className="threshold-result" />
      <span className="threshold-mark is-one">{THRESHOLD_MARKS.one}</span>
      <span className="threshold-mark is-zero">{THRESHOLD_MARKS.zero}</span>
    </span>
  )
}
