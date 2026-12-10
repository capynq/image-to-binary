//! One trained global GIF palette and its pixel-to-index mapping.

use std::sync::Arc;

use color_quant::NeuQuant;
use image_to_binary_core::ContractError;

use crate::ExportError;

/// Most entries a trained palette holds; the next index is the reserved transparent index.
pub const MAX_PALETTE_ENTRIES: usize = 255;

/// Training steps `NeuQuant` takes at least; smaller sample sets are cycled to reach it so that a
/// small animation still trains every neuron.
const MIN_TRAINING_STEPS: usize = 30_000;
/// Training steps beyond which the sample factor grows instead of the work.
const TARGET_TRAINING_STEPS: usize = 200_000;
const MAX_SAMPLE_FACTOR: usize = 30;
const CACHE_BITS: u32 = 16;
const EMPTY_KEY: u32 = u32::MAX;

/// A global palette of 1 to 255 RGB colours, cheap to clone.
///
/// Invariants: the table is a non-empty multiple of three bytes at most `255 * 3` long. A palette
/// from [`GifPalette::train`] depends only on its samples and pinned colour.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GifPalette {
    table: Arc<[u8]>,
}

impl GifPalette {
    /// Trains a palette on `samples`, the RGB colours a render can paint, and makes `pinned`
    /// (the background) an exact entry.
    ///
    /// With at most 255 distinct sample colours the palette is exactly those colours in
    /// ascending packed-RGB order. Otherwise it is a 255-entry `NeuQuant` network trained over the
    /// samples in order at a sample factor derived from their count, after which the entry nearest
    /// `pinned` is replaced by it. Training is deterministic.
    ///
    /// # Errors
    ///
    /// Returns [`ContractError::InvalidSettings`] for an empty sample set,
    /// [`ContractError::ResourceLimitExceeded`] when the training buffers cannot be reserved and
    /// [`ContractError::ArithmeticOverflow`] when a size overflows.
    pub fn train(samples: &[[u8; 3]], pinned: [u8; 3]) -> Result<Self, ExportError> {
        if samples.is_empty() {
            return Err(ContractError::InvalidSettings("palette samples").into());
        }
        let colors = match distinct_colors(samples, pinned)? {
            Some(colors) => colors,
            None => neuquant_colors(samples, pinned)?,
        };
        let mut table = Vec::new();
        table
            .try_reserve_exact(colors.len() * 3)
            .map_err(|_| ContractError::ResourceLimitExceeded)?;
        for color in colors {
            table.extend_from_slice(&color);
        }
        Ok(Self {
            table: Arc::from(table),
        })
    }

    /// Returns the number of entries, in `1..=255`.
    #[must_use]
    pub fn len(&self) -> usize {
        self.table.len() / 3
    }

    /// Returns false: a palette always has at least one entry.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.table.is_empty()
    }

    /// Returns the entries as consecutive RGB triples.
    #[must_use]
    pub fn colors(&self) -> &[u8] {
        &self.table
    }

    /// Returns the nearest entry to `pixel` by squared RGB distance; the lowest index wins ties.
    fn nearest(&self, pixel: [u8; 3]) -> u8 {
        let mut best = 0_usize;
        let mut best_distance = u32::MAX;
        for (index, entry) in self.table.chunks_exact(3).enumerate() {
            let distance = squared_distance([entry[0], entry[1], entry[2]], pixel);
            if distance < best_distance {
                best = index;
                best_distance = distance;
            }
        }
        u8::try_from(best).unwrap_or(0)
    }
}

fn squared_distance(left: [u8; 3], right: [u8; 3]) -> u32 {
    left.iter()
        .zip(right)
        .map(|(a, b)| {
            let difference = u32::from(a.abs_diff(b));
            difference * difference
        })
        .sum()
}

fn pack(color: [u8; 3]) -> u32 {
    (u32::from(color[0]) << 16) | (u32::from(color[1]) << 8) | u32::from(color[2])
}

fn slot_of(key: u32) -> usize {
    usize::try_from(key.wrapping_mul(0x9E37_79B1) >> (32 - CACHE_BITS)).unwrap_or(0)
}

fn unpack(value: u32) -> [u8; 3] {
    [
        u8::try_from((value >> 16) & 0xff).unwrap_or(0),
        u8::try_from((value >> 8) & 0xff).unwrap_or(0),
        u8::try_from(value & 0xff).unwrap_or(0),
    ]
}

/// The distinct colours of `samples` and `pinned` in ascending packed order when there are at
/// most 255 of them, otherwise `None`.
fn distinct_colors(
    samples: &[[u8; 3]],
    pinned: [u8; 3],
) -> Result<Option<Vec<[u8; 3]>>, ContractError> {
    let mut seen = Vec::new();
    seen.try_reserve_exact(1 << 18)
        .map_err(|_| ContractError::ResourceLimitExceeded)?;
    seen.resize(1 << 18, 0_u64);
    let mut found: Vec<u32> = Vec::new();
    for color in std::iter::once(&pinned).chain(samples) {
        let value = pack(*color);
        let (word, bit) = (usize::try_from(value >> 6).unwrap_or(0), value & 63);
        if seen[word] >> bit & 1 == 0 {
            seen[word] |= 1 << bit;
            if found.len() == MAX_PALETTE_ENTRIES {
                return Ok(None);
            }
            found.push(value);
        }
    }
    found.sort_unstable();
    Ok(Some(found.into_iter().map(unpack).collect()))
}

fn neuquant_colors(samples: &[[u8; 3]], pinned: [u8; 3]) -> Result<Vec<[u8; 3]>, ContractError> {
    let steps = samples.len().max(MIN_TRAINING_STEPS);
    let length = steps
        .checked_mul(4)
        .ok_or(ContractError::ArithmeticOverflow)?;
    let mut rgba = Vec::new();
    rgba.try_reserve_exact(length)
        .map_err(|_| ContractError::ResourceLimitExceeded)?;
    for color in samples.iter().cycle().take(steps) {
        rgba.extend_from_slice(&[color[0], color[1], color[2], 255]);
    }
    let factor = i32::try_from((steps / TARGET_TRAINING_STEPS).clamp(1, MAX_SAMPLE_FACTOR))
        .map_err(|_| ContractError::ArithmeticOverflow)?;
    let network = NeuQuant::new(factor, MAX_PALETTE_ENTRIES, &rgba);
    drop(rgba);
    let mut colors: Vec<[u8; 3]> = network
        .color_map_rgb()
        .chunks_exact(3)
        .map(|entry| [entry[0], entry[1], entry[2]])
        .collect();
    let nearest = colors
        .iter()
        .enumerate()
        .min_by_key(|(index, color)| (squared_distance(**color, pinned), *index))
        .map(|(index, _)| index);
    if let Some(slot) = nearest.and_then(|index| colors.get_mut(index)) {
        *slot = pinned;
    }
    Ok(colors)
}

/// Maps RGB pixels to palette indices through a fixed-size direct-mapped cache.
///
/// The cache only avoids repeating the nearest-entry search: a hit and a miss return the same
/// index, so evictions never change the output.
#[derive(Debug)]
pub(crate) struct PaletteMapper {
    palette: GifPalette,
    keys: Vec<u32>,
    indices: Vec<u8>,
}

impl PaletteMapper {
    pub(crate) fn new(palette: GifPalette) -> Result<Self, ContractError> {
        let slots = 1_usize << CACHE_BITS;
        let mut keys = Vec::new();
        keys.try_reserve_exact(slots)
            .map_err(|_| ContractError::ResourceLimitExceeded)?;
        keys.resize(slots, EMPTY_KEY);
        let mut indices = Vec::new();
        indices
            .try_reserve_exact(slots)
            .map_err(|_| ContractError::ResourceLimitExceeded)?;
        indices.resize(slots, 0);
        Ok(Self {
            palette,
            keys,
            indices,
        })
    }

    pub(crate) fn palette(&self) -> &GifPalette {
        &self.palette
    }

    pub(crate) fn index_of(&mut self, pixel: [u8; 3]) -> u8 {
        let key = pack(pixel);
        let slot = slot_of(key);
        match (self.keys.get(slot), self.indices.get(slot)) {
            (Some(held), Some(index)) if *held == key => *index,
            _ => {
                let index = self.palette.nearest(pixel);
                if let (Some(held), Some(entry)) =
                    (self.keys.get_mut(slot), self.indices.get_mut(slot))
                {
                    *held = key;
                    *entry = index;
                }
                index
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn gradient(count: u32) -> Vec<[u8; 3]> {
        (0..count)
            .map(|step| {
                let value = u8::try_from(step * 255 / (count - 1)).unwrap();
                [value, 255 - value, value / 2]
            })
            .collect()
    }

    #[test]
    fn few_colours_become_exactly_those_colours_in_packed_order() {
        let samples = [[9, 9, 9], [1, 2, 3], [9, 9, 9], [200, 0, 0]];
        let palette = GifPalette::train(&samples, [0, 0, 0]).unwrap();
        assert_eq!(palette.colors(), [0, 0, 0, 1, 2, 3, 9, 9, 9, 200, 0, 0]);
        assert_eq!(palette.len(), 4);
        let mut mapper = PaletteMapper::new(palette).unwrap();
        assert_eq!(mapper.index_of([9, 9, 9]), 2);
        assert_eq!(mapper.index_of([201, 1, 0]), 3);
    }

    #[test]
    fn many_colours_train_255_entries_with_an_exact_background() {
        let samples = gradient(2000);
        let background = [3, 250, 1];
        let palette = GifPalette::train(&samples, background).unwrap();
        assert_eq!(palette.len(), MAX_PALETTE_ENTRIES);
        assert!(palette
            .colors()
            .chunks_exact(3)
            .any(|entry| entry == background));
        let mut mapper = PaletteMapper::new(palette.clone()).unwrap();
        let index = usize::from(mapper.index_of(background));
        assert_eq!(&palette.colors()[index * 3..][..3], background);
        let total: u32 = samples
            .iter()
            .map(|sample| {
                let index = usize::from(mapper.index_of(*sample));
                let entry = &palette.colors()[index * 3..][..3];
                squared_distance([entry[0], entry[1], entry[2]], *sample)
            })
            .sum();
        assert!(total / 2000 < 40, "mean squared error {}", total / 2000);
    }

    #[test]
    fn training_is_deterministic() {
        let samples = gradient(5000);
        let first = GifPalette::train(&samples, [0, 0, 0]).unwrap();
        assert_eq!(first, GifPalette::train(&samples, [0, 0, 0]).unwrap());
    }

    #[test]
    fn a_tiny_set_with_many_colours_still_trains_its_neurons() {
        let samples = gradient(300);
        let palette = GifPalette::train(&samples, [0, 255, 0]).unwrap();
        let mut mapper = PaletteMapper::new(palette.clone()).unwrap();
        for sample in &samples {
            let index = usize::from(mapper.index_of(*sample));
            let entry = &palette.colors()[index * 3..][..3];
            let distance = squared_distance([entry[0], entry[1], entry[2]], *sample);
            assert!(distance <= 3 * 12 * 12, "{sample:?} -> {entry:?}");
        }
    }

    #[test]
    fn the_mapper_returns_the_nearest_entry_on_hits_and_misses() {
        let palette = GifPalette::train(&gradient(1000), [0, 0, 0]).unwrap();
        let reference = palette.clone();
        let mut mapper = PaletteMapper::new(palette).unwrap();
        let probes: Vec<[u8; 3]> = (0..8_000_u32)
            .map(|n| {
                let n = n.wrapping_mul(2_654_435_761);
                [8_u32, 16, 24].map(|shift| u8::try_from((n >> shift) & 0xff).unwrap())
            })
            .collect();
        for _ in 0..2 {
            for probe in &probes {
                assert_eq!(mapper.index_of(*probe), reference.nearest(*probe));
            }
        }
    }

    #[test]
    fn colliding_colours_evict_each_other_without_changing_the_result() {
        let palette = GifPalette::train(&gradient(1000), [0, 0, 0]).unwrap();
        let reference = palette.clone();
        let mut mapper = PaletteMapper::new(palette).unwrap();
        let first = [10, 20, 30];
        let second = (0..=255_u8)
            .flat_map(|red| (0..=255_u8).map(move |green| [red, green, 7]))
            .find(|color| *color != first && slot_of(pack(*color)) == slot_of(pack(first)))
            .unwrap();
        for _ in 0..3 {
            assert_eq!(mapper.index_of(first), reference.nearest(first));
            assert_eq!(mapper.index_of(second), reference.nearest(second));
        }
    }

    #[test]
    fn empty_samples_are_rejected() {
        assert!(matches!(
            GifPalette::train(&[], [0, 0, 0]),
            Err(ExportError::Contract(ContractError::InvalidSettings(_)))
        ));
    }
}
