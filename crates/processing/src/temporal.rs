//! Temporal stabilization of sampled grids across animation frames.

use image_to_binary_core::{ContractError, MAX_SMOOTHING, MAX_STEADINESS};

use crate::{SampleCell, SampleGrid};

/// Validated temporal filter that turns freshly sampled grids into stable grids.
///
/// Invariants: `steadiness` lies in `0..=MAX_STEADINESS` and `smoothing`, in percent, in
/// `0..=MAX_SMOOTHING`. The filter with every field zero is the identity:
/// [`TemporalFilter::derive`] then returns the fresh grid unchanged. Callers skip the
/// temporal track for it, except a source-colour GIF export, which builds an identity track to
/// train its palette.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub struct TemporalFilter {
    steadiness: u8,
    smoothing: u8,
}

impl TemporalFilter {
    /// Returns the filter that never changes a sampled grid.
    #[must_use]
    pub const fn identity() -> Self {
        Self {
            steadiness: 0,
            smoothing: 0,
        }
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
        Ok(Self {
            steadiness,
            smoothing: 0,
        })
    }

    /// Returns this filter with `smoothing` percent of temporal smoothing.
    ///
    /// # Errors
    ///
    /// Returns [`ContractError::InvalidSettings`] when `smoothing` exceeds `MAX_SMOOTHING`.
    pub const fn with_smoothing(self, smoothing: u8) -> Result<Self, ContractError> {
        if smoothing > MAX_SMOOTHING {
            return Err(ContractError::InvalidSettings("smoothing"));
        }
        Ok(Self { smoothing, ..self })
    }

    /// Returns the largest per-channel change, in levels, that keeps a cell as it was.
    #[must_use]
    pub const fn steadiness(self) -> u8 {
        self.steadiness
    }

    /// Returns the percentage by which each cell is eased towards the new sample before the
    /// steadiness hold.
    #[must_use]
    pub const fn smoothing(self) -> u8 {
        self.smoothing
    }

    /// Returns whether this filter leaves every grid unchanged.
    #[must_use]
    pub const fn is_identity(self) -> bool {
        self.steadiness == 0 && self.smoothing == 0
    }

    /// Derives the stable grid of a frame from the stable grid of the frame before it and the
    /// frame's freshly sampled grid.
    ///
    /// Smoothing comes first: every cell's luma and RGBA channel moves from its previous value
    /// towards the fresh one by `(100 - smoothing)` percent, the step rounded half away from
    /// zero. Steadiness then keeps the previous cell whole when the eased luma and every eased
    /// channel differ from it by at most `steadiness` levels; otherwise the eased cell is taken,
    /// so every channel is released together. The first frame has no previous grid and is used
    /// raw by the caller.
    ///
    /// Rounding half away from zero stalls a cell that is only a few levels short of its target
    /// once `smoothing` exceeds 50: at 90 percent a gap of up to 4 levels never closes.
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
        let weight = i32::from(100 - self.smoothing);
        for (cell, held) in fresh.cells_mut().iter_mut().zip(previous.cells()) {
            let target = if self.smoothing == 0 {
                *cell
            } else {
                ease(*held, *cell, weight)
            };
            let steady = target.luma().abs_diff(held.luma()) <= band
                && target
                    .color()
                    .iter()
                    .zip(held.color())
                    .all(|(new, old)| new.abs_diff(old) <= band);
            *cell = if steady { *held } else { target };
        }
        Ok(fresh)
    }
}

/// Moves `previous` towards `fresh` by `weight` percent in luma and every channel.
fn ease(previous: SampleCell, fresh: SampleCell, weight: i32) -> SampleCell {
    let mut color = previous.color();
    for (channel, target) in color.iter_mut().zip(fresh.color()) {
        *channel = step(*channel, target, weight);
    }
    SampleCell::new(step(previous.luma(), fresh.luma(), weight), color)
}

/// One eased level: `previous + (fresh - previous) * weight / 100`, rounded half away from
/// zero and clamped to the `u8` range.
fn step(previous: u8, fresh: u8, weight: i32) -> u8 {
    let difference = i32::from(fresh) - i32::from(previous);
    let moved = (difference.abs() * weight + 50) / 100;
    let eased = i32::from(previous) + difference.signum() * moved;
    u8::try_from(eased.clamp(0, i32::from(u8::MAX))).unwrap_or(previous)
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

    fn smoothed(smoothing: u8) -> TemporalFilter {
        TemporalFilter::identity()
            .with_smoothing(smoothing)
            .unwrap()
    }

    #[test]
    fn smoothing_is_bounded_and_part_of_the_identity() {
        assert!(TemporalFilter::identity()
            .with_smoothing(MAX_SMOOTHING)
            .is_ok());
        assert_eq!(
            TemporalFilter::identity().with_smoothing(MAX_SMOOTHING + 1),
            Err(ContractError::InvalidSettings("smoothing"))
        );
        assert!(!smoothed(1).is_identity());
        assert!(smoothed(0).is_identity());
        assert_eq!(smoothed(40).smoothing(), 40);
    }

    #[test]
    fn smoothing_rounds_half_away_from_zero() {
        let previous = grid(&[
            (10, [10, 10, 10, 255]),
            (10, [10, 10, 10, 255]),
            (200, [200, 200, 200, 255]),
            (200, [200, 200, 200, 255]),
        ]);
        let fresh = grid(&[
            (15, [11, 15, 16, 255]),
            (17, [12, 13, 14, 255]),
            (195, [199, 195, 194, 255]),
            (185, [198, 197, 196, 255]),
        ]);
        let eased = smoothed(50).derive(&previous, fresh).unwrap();
        assert_eq!(
            lumas(&eased),
            vec![13, 14, 197, 192],
            "2.5 -> 3, 3.5 -> 4, -2.5 -> -3, -7.5 -> -8"
        );
        assert_eq!(eased.cells()[0].color(), [11, 13, 13, 255]);
        assert_eq!(eased.cells()[1].color(), [11, 12, 12, 255]);
        assert_eq!(eased.cells()[2].color(), [199, 197, 197, 255]);
        assert_eq!(eased.cells()[3].color(), [199, 198, 198, 255]);
    }

    #[test]
    fn an_eased_value_stays_between_the_previous_and_the_fresh_one() {
        let previous = grid(&[(0, [0, 255, 0, 255]), (255, [255, 0, 255, 0])]);
        let fresh = grid(&[(255, [255, 0, 255, 0]), (0, [0, 255, 0, 255])]);
        for smoothing in [1, 25, 50, 90] {
            let eased = smoothed(smoothing)
                .derive(&previous, grid_of(&fresh))
                .unwrap();
            for ((before, after), now) in previous
                .cells()
                .iter()
                .zip(fresh.cells())
                .zip(eased.cells())
            {
                let channels = [(before.luma(), after.luma(), now.luma())]
                    .into_iter()
                    .chain(
                        before
                            .color()
                            .into_iter()
                            .zip(after.color())
                            .zip(now.color())
                            .map(|((old, new), mid)| (old, new, mid)),
                    );
                for (old, new, mid) in channels {
                    assert!((old.min(new)..=old.max(new)).contains(&mid), "{smoothing}");
                }
            }
        }
    }

    fn grid_of(source: &SampleGrid) -> SampleGrid {
        SampleGrid::from_cells(source.width(), source.height(), source.cells().to_vec())
    }

    #[test]
    fn smoothing_converges_on_a_constant_input() {
        let target = grid(&[(200, [200, 120, 40, 255])]);
        for smoothing in [10, 40, 50] {
            let filter = smoothed(smoothing);
            let mut stable = grid(&[(20, [20, 250, 130, 0])]);
            let mut previous_gap = u8::MAX;
            for _ in 0..200 {
                stable = filter.derive(&stable, grid_of(&target)).unwrap();
                let gap = stable.cells()[0].luma().abs_diff(200);
                assert!(gap <= previous_gap, "the gap never grows");
                previous_gap = gap;
            }
            assert_eq!(stable.cells(), target.cells(), "smoothing {smoothing}");
        }
    }

    #[test]
    fn heavy_smoothing_stalls_within_four_levels() {
        let target = grid(&[(200, [200, 120, 40, 255])]);
        let filter = smoothed(MAX_SMOOTHING);
        let mut stable = grid(&[(20, [20, 250, 130, 0])]);
        for _ in 0..400 {
            stable = filter.derive(&stable, grid_of(&target)).unwrap();
        }
        let cell = stable.cells()[0];
        assert!(cell.luma().abs_diff(200) <= 4);
        assert!(cell
            .color()
            .iter()
            .zip(target.cells()[0].color())
            .all(|(reached, wanted)| reached.abs_diff(wanted) <= 4));
    }

    #[test]
    fn steadiness_compares_the_eased_cell_against_the_previous_one() {
        let previous = grid(&[(100, [100, 100, 100, 255]), (100, [100, 100, 100, 255])]);
        let fresh = grid(&[(120, [120, 120, 120, 255]), (140, [140, 140, 140, 255])]);
        let filter = TemporalFilter::new(10).unwrap().with_smoothing(50).unwrap();
        let stable = filter.derive(&previous, fresh).unwrap();
        assert_eq!(
            lumas(&stable),
            vec![100, 120],
            "a half-step of 10 holds; a half-step of 20 releases to the eased value"
        );
        assert_eq!(stable.cells()[1].color(), [120, 120, 120, 255]);
    }
}
