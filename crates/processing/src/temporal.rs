//! Temporal stabilization of sampled grids across animation frames.

use image_to_binary_core::{ContractError, MAX_STEADINESS};

use crate::SampleGrid;

/// Validated temporal filter that turns freshly sampled grids into stable grids.
///
/// Invariant: `steadiness` lies in `0..=MAX_STEADINESS`. The filter with every field zero is
/// the identity: [`TemporalFilter::derive`] then returns the fresh grid unchanged, and callers
/// skip the temporal track altogether.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub struct TemporalFilter {
    steadiness: u8,
}

impl TemporalFilter {
    /// Returns the filter that never changes a sampled grid.
    #[must_use]
    pub const fn identity() -> Self {
        Self { steadiness: 0 }
    }

    /// Validates a steadiness in colour levels.
    ///
    /// # Errors
    ///
    /// Returns [`ContractError::InvalidSettings`] when `steadiness` exceeds `MAX_STEADINESS`.
    pub const fn new(steadiness: u8) -> Result<Self, ContractError> {
        if steadiness > MAX_STEADINESS {
            return Err(ContractError::InvalidSettings("steadiness"));
        }
        Ok(Self { steadiness })
    }

    /// Returns the largest per-channel change, in levels, that keeps a cell as it was.
    #[must_use]
    pub const fn steadiness(self) -> u8 {
        self.steadiness
    }

    /// Returns whether this filter leaves every grid unchanged.
    #[must_use]
    pub const fn is_identity(self) -> bool {
        self.steadiness == 0
    }

    /// Derives the stable grid of a frame from the stable grid of the frame before it and the
    /// frame's freshly sampled grid.
    ///
    /// A cell keeps its previous value when its luma and every RGBA channel differ from the
    /// previous cell by at most `steadiness` levels; otherwise it takes the fresh value, so
    /// every channel is released together. The first frame has no previous grid and is used
    /// raw by the caller.
    ///
    /// # Errors
    ///
    /// Returns [`ContractError::InvalidDimensions`] when the two grids differ in cell counts,
    /// sampling mode or source-cell sizes.
    pub fn derive(
        self,
        previous: &SampleGrid,
        mut fresh: SampleGrid,
    ) -> Result<SampleGrid, ContractError> {
        if !previous.same_geometry(&fresh) {
            return Err(ContractError::InvalidDimensions);
        }
        let band = self.steadiness;
        for (cell, held) in fresh.cells_mut().iter_mut().zip(previous.cells()) {
            let steady = cell.luma().abs_diff(held.luma()) <= band
                && cell
                    .color()
                    .iter()
                    .zip(held.color())
                    .all(|(new, old)| new.abs_diff(old) <= band);
            if steady {
                *cell = *held;
            }
        }
        Ok(fresh)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::SampleCell;

    fn grid(cells: &[(u8, [u8; 4])]) -> SampleGrid {
        let cells = cells
            .iter()
            .map(|&(luma, color)| SampleCell::new(luma, color))
            .collect::<Vec<_>>();
        SampleGrid::from_cells(u32::try_from(cells.len()).unwrap(), 1, cells)
    }

    fn lumas(grid: &SampleGrid) -> Vec<u8> {
        grid.cells().iter().map(|cell| cell.luma()).collect()
    }

    #[test]
    fn steadiness_is_bounded() {
        assert!(TemporalFilter::new(MAX_STEADINESS).is_ok());
        assert_eq!(
            TemporalFilter::new(MAX_STEADINESS + 1),
            Err(ContractError::InvalidSettings("steadiness"))
        );
        assert!(TemporalFilter::identity().is_identity());
        assert!(!TemporalFilter::new(1).unwrap().is_identity());
    }

    #[test]
    fn a_cell_inside_the_band_keeps_its_previous_value() {
        let previous = grid(&[(100, [100, 100, 100, 255]), (200, [200, 10, 0, 255])]);
        let fresh = grid(&[(110, [108, 110, 92, 255]), (190, [195, 15, 5, 250])]);
        let stable = TemporalFilter::new(10)
            .unwrap()
            .derive(&previous, fresh)
            .unwrap();
        assert_eq!(stable.cells(), previous.cells());
    }

    #[test]
    fn a_cell_beyond_the_band_takes_the_fresh_value() {
        let previous = grid(&[(100, [100, 100, 100, 255]), (100, [100, 100, 100, 255])]);
        let fresh = grid(&[(111, [100, 100, 100, 255]), (100, [100, 100, 100, 255])]);
        let stable = TemporalFilter::new(10)
            .unwrap()
            .derive(&previous, fresh)
            .unwrap();
        assert_eq!(lumas(&stable), vec![111, 100]);
    }

    #[test]
    fn one_colour_channel_beyond_the_band_releases_the_whole_cell() {
        let previous = grid(&[(100, [100, 100, 100, 255])]);
        let fresh = grid(&[(100, [100, 100, 111, 255])]);
        let stable = TemporalFilter::new(10)
            .unwrap()
            .derive(&previous, fresh)
            .unwrap();
        assert_eq!(stable.cells()[0].color(), [100, 100, 111, 255]);
        let alpha = grid(&[(100, [100, 100, 100, 244])]);
        let stable = TemporalFilter::new(10)
            .unwrap()
            .derive(&previous, alpha)
            .unwrap();
        assert_eq!(stable.cells()[0].color(), [100, 100, 100, 244]);
    }

    #[test]
    fn the_band_edge_is_inclusive() {
        let previous = grid(&[(100, [0, 0, 0, 255])]);
        let held = TemporalFilter::new(8)
            .unwrap()
            .derive(&previous, grid(&[(108, [8, 0, 0, 255])]))
            .unwrap();
        assert_eq!(held.cells(), previous.cells());
    }

    #[test]
    fn the_identity_filter_returns_equal_cells() {
        let previous = grid(&[(100, [100, 100, 100, 255]), (7, [7, 7, 7, 255])]);
        let fresh = grid(&[(101, [101, 100, 100, 255]), (7, [7, 7, 7, 255])]);
        let expected = fresh.cells().to_vec();
        let stable = TemporalFilter::identity().derive(&previous, fresh).unwrap();
        assert_eq!(stable.cells(), expected.as_slice());
    }

    #[test]
    fn mismatched_geometry_is_a_contract_error() {
        let previous = grid(&[(1, [1, 1, 1, 255]), (2, [2, 2, 2, 255])]);
        let narrower = grid(&[(1, [1, 1, 1, 255])]);
        assert_eq!(
            TemporalFilter::new(4).unwrap().derive(&previous, narrower),
            Err(ContractError::InvalidDimensions)
        );
    }
}
