import { useId } from 'react'
import {
  STEADINESS_FADE,
  STEADINESS_MASK_COLOUR,
  STEADINESS_NOISE,
  STEADINESS_NOISE_TONE,
} from './sliderPaints.constants'

/**
 * The Steadiness track as flickering noise that calms to a flat tone from left to right: at 0
 * the hold is off and every small change flips a cell; towards the end cells hold still.
 */
export function SteadinessPaint() {
  const id = useId()
  const noise = `${id}-noise`
  const fade = `${id}-fade`
  const calm = `${id}-calm`
  return (
    <svg className="steadiness-paint" focusable="false">
      <defs>
        <filter id={noise} x="0" y="0" width="1" height="1" colorInterpolationFilters="sRGB">
          <feTurbulence
            type="fractalNoise"
            baseFrequency={STEADINESS_NOISE.frequency}
            numOctaves={STEADINESS_NOISE.octaves}
            seed={STEADINESS_NOISE.seed}
          />
          <feColorMatrix type="matrix" values={STEADINESS_NOISE_TONE} />
        </filter>
        <linearGradient id={fade}>
          {STEADINESS_FADE.map(([offset, opacity]) => (
            <stop
              key={offset}
              offset={offset}
              stopColor={STEADINESS_MASK_COLOUR}
              stopOpacity={opacity}
            />
          ))}
        </linearGradient>
        <mask id={calm}>
          <rect width="100%" height="100%" fill={`url(#${fade})`} />
        </mask>
      </defs>
      <rect width="100%" height="100%" filter={`url(#${noise})`} mask={`url(#${calm})`} />
    </svg>
  )
}
