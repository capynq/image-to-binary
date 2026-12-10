//! Colour samples for training one global palette over a whole animation.

use std::sync::Arc;

use image_to_binary_core::ContractError;

use crate::style::{matte, mix};
use crate::{Rgb, SampleGrid};

/// Glyph coverage percentages whose blends with the background are sampled besides the full
/// glyph colour: eighths of coverage, rounded. Block mode paints coverages of 25, 50 and 75
/// percent; font glyphs paint every level between. Three levels left anti-aliased edges visibly
/// coarser than per-frame palettes on kitten-knight, seven did not.
const COVERAGE_PERCENTS: [u32; 7] = [12, 25, 37, 50, 62, 75, 87];
const COVERAGE_SCALE: u32 = 100;

/// Returns the colours a source-colour render of `grids` paints, as RGB samples for palette
/// training.
///
/// The first sample is `background`. Each retained cell then contributes its glyph colour, the
/// cell colour matted over `background` by its alpha exactly as the renderer does, followed by
/// that colour's blends with `background` at 12, 25, 37, 50, 62, 75 and 87 percent coverage,
/// which is what anti-aliased glyph edges and block glyphs paint. When the grids hold more than `max_cells`
/// cells in total, every `stride`-th cell of the concatenated grids is retained, with
/// `stride = ceil(total / max_cells)`, so the result depends only on the grids, `background`
/// and `max_cells`.
///
/// # Errors
///
/// Returns [`ContractError::InvalidSettings`] when `max_cells` is zero,
/// [`ContractError::ResourceLimitExceeded`] when the sample storage cannot be reserved, and
/// [`ContractError::ArithmeticOverflow`] when a count overflows.
pub fn source_palette_samples(
    grids: &[Arc<SampleGrid>],
    background: Rgb,
    max_cells: usize,
) -> Result<Vec<[u8; 3]>, ContractError> {
    if max_cells == 0 {
        return Err(ContractError::InvalidSettings("palette sample cells"));
    }
    let total = grids.iter().try_fold(0_usize, |sum, grid| {
        sum.checked_add(grid.len())
            .ok_or(ContractError::ArithmeticOverflow)
    })?;
    let stride = total.div_ceil(max_cells).max(1);
    let retained = total.div_ceil(stride);
    let per_cell = COVERAGE_PERCENTS.len() + 1;
    let capacity = retained
        .checked_mul(per_cell)
        .and_then(|samples| samples.checked_add(1))
        .ok_or(ContractError::ArithmeticOverflow)?;
    let mut samples = Vec::new();
    samples
        .try_reserve_exact(capacity)
        .map_err(|_| ContractError::ResourceLimitExceeded)?;
    samples.push([background.red, background.green, background.blue]);
    let mut position = 0_usize;
    for grid in grids {
        for cell in grid.cells() {
            if position % stride == 0 {
                let glyph = matte(cell.color(), background)?;
                samples.push([glyph.red, glyph.green, glyph.blue]);
                for percent in COVERAGE_PERCENTS {
                    samples.push(mix(glyph, background, percent, COVERAGE_SCALE)?);
                }
            }
            position = position
                .checked_add(1)
                .ok_or(ContractError::ArithmeticOverflow)?;
        }
    }
    Ok(samples)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::SampleCell;

    const BLACK: Rgb = Rgb {
        red: 0,
        green: 0,
        blue: 0,
    };

    fn grid(colors: &[[u8; 4]]) -> Arc<SampleGrid> {
        let cells = colors
            .iter()
            .map(|color| SampleCell::new(0, *color))
            .collect::<Vec<_>>();
        let width = u32::try_from(cells.len()).unwrap();
        Arc::new(SampleGrid::from_cells(width, 1, cells))
    }

    #[test]
    fn a_cell_yields_its_glyph_colour_and_blends_after_the_background() {
        let samples = source_palette_samples(&[grid(&[[200, 100, 0, 255]])], BLACK, 10).unwrap();
        assert_eq!(
            samples,
            [
                [0, 0, 0],
                [200, 100, 0],
                [24, 12, 0],
                [50, 25, 0],
                [74, 37, 0],
                [100, 50, 0],
                [124, 62, 0],
                [150, 75, 0],
                [174, 87, 0]
            ]
        );
    }

    #[test]
    fn alpha_is_matted_over_the_background_like_the_renderer() {
        let background = Rgb {
            red: 10,
            green: 20,
            blue: 30,
        };
        let samples =
            source_palette_samples(&[grid(&[[255, 255, 255, 0]])], background, 10).unwrap();
        assert_eq!(samples[0], [10, 20, 30]);
        assert_eq!(samples[1], [10, 20, 30]);
        let matted = matte([200, 100, 50, 128], background).unwrap();
        let samples =
            source_palette_samples(&[grid(&[[200, 100, 50, 128]])], background, 10).unwrap();
        assert_eq!(samples[1], [matted.red, matted.green, matted.blue]);
    }

    #[test]
    fn a_stride_keeps_every_nth_cell_across_grids_and_is_deterministic() {
        let colors: Vec<[u8; 4]> = (0..10_u8).map(|value| [value, 0, 0, 255]).collect();
        let grids = [grid(&colors[..4]), grid(&colors[4..])];
        let first = source_palette_samples(&grids, BLACK, 4).unwrap();
        assert_eq!(first, source_palette_samples(&grids, BLACK, 4).unwrap());
        let glyphs: Vec<u8> = first[1..]
            .chunks_exact(8)
            .map(|group| group[0][0])
            .collect();
        assert_eq!(glyphs, [0, 3, 6, 9]);
        let all = source_palette_samples(&grids, BLACK, 10).unwrap();
        assert_eq!(all.len(), 1 + 10 * 8);
    }

    #[test]
    fn zero_cells_is_an_invalid_setting() {
        assert!(matches!(
            source_palette_samples(&[], BLACK, 0),
            Err(ContractError::InvalidSettings(_))
        ));
        assert_eq!(source_palette_samples(&[], BLACK, 1).unwrap(), [[0, 0, 0]]);
    }
}
