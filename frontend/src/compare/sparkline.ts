import {
  SPARKLINE_HEIGHT,
  SPARKLINE_MIN_MAX,
  SPARKLINE_PAD_X,
  SPARKLINE_PAD_Y,
  SPARKLINE_STEP,
  SPARKLINE_WIDTH,
} from './compare.constants'

export interface SparkGeometry {
  readonly width: number
  readonly height: number
  readonly padX: number
  readonly padY: number
}

export const SPARK_GEOMETRY: SparkGeometry = {
  width: SPARKLINE_WIDTH,
  height: SPARKLINE_HEIGHT,
  padX: SPARKLINE_PAD_X,
  padY: SPARKLINE_PAD_Y,
}

type Series = ReadonlyArray<number>

function finite(value: number): number {
  return Number.isFinite(value) ? value : 0
}

function round(value: number): number {
  return Math.round(value * 100) / 100
}

/** Top of the shared y axis: the largest share rounded up to the next step, never above 1. */
export function sparklineMax(series: ReadonlyArray<Series>): number {
  let largest = 0
  for (const values of series) {
    for (const value of values) largest = Math.max(largest, finite(value))
  }
  const stepped = Math.ceil(largest / SPARKLINE_STEP - 1e-9) * SPARKLINE_STEP
  return Math.min(1, Math.max(SPARKLINE_MIN_MAX, round(stepped)))
}

/** Shared x axis length: the longest series, so shorter series end early instead of stretching. */
export function sparklineLength(series: ReadonlyArray<Series>): number {
  return series.reduce((longest, values) => Math.max(longest, values.length), 0)
}

export function pointX(index: number, length: number, geometry: SparkGeometry): number {
  if (length <= 1) return round(geometry.width / 2)
  const span = geometry.width - geometry.padX * 2
  return round(geometry.padX + (index * span) / (length - 1))
}

export function pointY(value: number, max: number, geometry: SparkGeometry): number {
  const span = geometry.height - geometry.padY * 2
  const ratio = max > 0 ? Math.min(1, Math.max(0, finite(value) / max)) : 0
  return round(geometry.height - geometry.padY - ratio * span)
}

/** SVG path data for one series; a single value draws a dot and an empty series nothing. */
export function sparklinePath(
  values: Series,
  length: number,
  max: number,
  geometry: SparkGeometry,
): string {
  if (values.length === 0) return ''
  const axis = Math.max(length, values.length)
  const points = values.map((value, index) => {
    const command = index === 0 ? 'M' : 'L'
    return `${command}${pointX(index, axis, geometry)},${pointY(value, max, geometry)}`
  })
  return values.length === 1 ? `${points[0] ?? ''}h0` : points.join('')
}
