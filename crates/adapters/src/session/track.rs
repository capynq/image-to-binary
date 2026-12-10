//! The session's temporal track: stable grids of an animation's frames, built in frame order.
//!
//! A track belongs to one [`TrackKey`] (cell geometry, sampling and temporal filter). Its grid
//! for frame `n` is derived from the stable grid of frame `n - 1` and frame `n`'s fresh sampled
//! grid, so the chain can only grow from frame 0 and a frame is never built out of order.
//!
//! Invariants:
//! - `grids[n]` is the stable grid of frame `n`; the vector is always a gapless prefix.
//! - `bytes` is the checked sum of `len * size_of::<SampleCell>()` over `grids` and never
//!   exceeds the slot's limit.
//! - At most one sampling task is in flight, for frame `grids.len()`, and it belongs to the
//!   generation it was created for. It is dropped when its job is cancelled, when a newer job
//!   that does not build a track is committed, and, at the next build, when it belongs to
//!   another generation; a dropped task is restarted from its frame's first cell.
//!
//! Completed grids persist across jobs of the same key, including cancelled and superseded
//! jobs. A different key replaces the whole track.
//!
//! Failure contract: a failed build keeps the completed prefix. Exceeding the byte limit fails
//! with [`ContractError::ResourceLimitExceeded`] and retains nothing beyond the limit.

use std::mem::size_of;
use std::sync::Arc;

use image_to_binary_core::{ContractError, Generation, Sampling};
use image_to_binary_processing::{
    SampleCell, SampleGrid, SamplingAdvance, SamplingTask, TemporalFilter,
};

use super::error::SessionError;
use super::settings::PreviewSettings;
use super::FrameSlot;

/// Largest number of bytes of stable cells one track retains (256 MiB).
pub(super) const TRACK_MAX_BYTES: u64 = 256 * 1024 * 1024;

/// What a track's grids were built from. Two jobs share a track exactly when their keys are equal.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) struct TrackKey {
    cell_size: u8,
    cell_height: u32,
    sampling: Sampling,
    filter: TemporalFilter,
}

impl TrackKey {
    pub(super) fn is_identity(self) -> bool {
        self.filter.is_identity()
    }

    pub(super) fn new(settings: PreviewSettings, cell_height: u32) -> Self {
        Self {
            cell_size: settings.cell_size,
            cell_height,
            sampling: settings.sampling,
            filter: settings.temporal,
        }
    }
}

fn cell_bytes() -> Option<u64> {
    u64::try_from(size_of::<SampleCell>()).ok()
}

#[derive(Debug)]
struct Pending {
    generation: Generation,
    task: Box<SamplingTask>,
}

#[derive(Debug)]
struct TemporalTrack {
    key: TrackKey,
    grids: Vec<Arc<SampleGrid>>,
    bytes: u64,
    pending: Option<Pending>,
}

impl TemporalTrack {
    fn new(key: TrackKey) -> Self {
        Self {
            key,
            grids: Vec::new(),
            bytes: 0,
            pending: None,
        }
    }

    fn begin_frame(
        &self,
        frames: &[FrameSlot],
        generation: Generation,
    ) -> Result<Box<SamplingTask>, SessionError> {
        let index = self.grids.len();
        let slot = frames.get(index).ok_or(SessionError::FrameOutOfRange {
            frame: index,
            count: frames.len(),
        })?;
        let key = self.key;
        Ok(Box::new(slot.sampler.task(
            key.cell_size,
            key.cell_height,
            key.sampling,
            generation,
        )?))
    }

    fn admit(&mut self, fresh: SampleGrid, limit: u64) -> Result<(), SessionError> {
        let stable = match self.grids.last() {
            Some(previous) => self.key.filter.derive(previous, fresh)?,
            None => fresh,
        };
        let bytes = u64::try_from(stable.len())
            .ok()
            .and_then(|cells| cells.checked_mul(cell_bytes()?))
            .ok_or(ContractError::ArithmeticOverflow)?;
        let total = self
            .bytes
            .checked_add(bytes)
            .ok_or(ContractError::ArithmeticOverflow)?;
        if total > limit {
            return Err(ContractError::ResourceLimitExceeded.into());
        }
        self.grids
            .try_reserve(1)
            .map_err(|_| ContractError::ResourceLimitExceeded)?;
        self.grids.push(Arc::new(stable));
        self.bytes = total;
        Ok(())
    }

    /// Spends `budget` source pixels on the frames after the completed prefix, until `goal`
    /// frames are complete or the budget is spent. Returns the completed frame count.
    fn advance(
        &mut self,
        frames: &[FrameSlot],
        generation: Generation,
        mut budget: u64,
        goal: usize,
        limit: u64,
    ) -> Result<usize, SessionError> {
        if self
            .pending
            .as_ref()
            .is_some_and(|pending| pending.generation != generation)
        {
            self.pending = None;
        }
        let goal = goal.min(frames.len());
        while self.grids.len() < goal && budget > 0 {
            let mut task = match self.pending.take() {
                Some(pending) => pending.task,
                None => self.begin_frame(frames, generation)?,
            };
            let before = task.progress().completed();
            match task.advance(budget, generation)? {
                SamplingAdvance::InProgress(_) => {
                    self.pending = Some(Pending { generation, task });
                    break;
                }
                SamplingAdvance::Completed(progress) => {
                    let spent = progress
                        .completed()
                        .checked_sub(before)
                        .ok_or(ContractError::InvalidProgress)?;
                    budget = budget.saturating_sub(spent);
                    self.admit(task.finish(generation)?, limit)?;
                }
            }
        }
        Ok(self.grids.len())
    }
}

/// Owns at most one [`TemporalTrack`] and the byte limit it is built under.
#[derive(Debug)]
pub(super) struct TrackSlot {
    current: Option<TemporalTrack>,
    limit_bytes: u64,
}

impl TrackSlot {
    pub(super) fn new(limit_bytes: u64) -> Self {
        Self {
            current: None,
            limit_bytes,
        }
    }

    fn matching(&self, key: TrackKey) -> Option<&TemporalTrack> {
        self.current.as_ref().filter(|track| track.key == key)
    }

    /// Returns how many leading frames are complete for `key`; `0` when the held track has
    /// another key or there is none.
    pub(super) fn completed(&self, key: TrackKey) -> usize {
        self.matching(key).map_or(0, |track| track.grids.len())
    }

    /// Returns the stable grid of `frame` when the track for `key` has completed it.
    pub(super) fn grid(&self, key: TrackKey, frame: usize) -> Option<Arc<SampleGrid>> {
        self.matching(key)
            .and_then(|track| track.grids.get(frame))
            .map(Arc::clone)
    }

    /// Returns every completed stable grid for `key` in frame order.
    pub(super) fn grids(&self, key: TrackKey) -> Vec<Arc<SampleGrid>> {
        self.matching(key)
            .map_or_else(Vec::new, |track| track.grids.clone())
    }

    /// Whether a complete track for `key` over `frames` fits the byte limit, judged from the
    /// grid sizes alone, before any frame is sampled.
    ///
    /// # Errors
    ///
    /// Returns a geometry error from the sampler or an arithmetic overflow.
    pub(super) fn can_hold(
        &self,
        key: TrackKey,
        frames: &[FrameSlot],
    ) -> Result<bool, SessionError> {
        let mut total = 0_u64;
        for slot in frames {
            let (columns, rows) =
                slot.sampler
                    .grid_size(key.cell_size, key.cell_height, key.sampling)?;
            total = u64::from(columns)
                .checked_mul(u64::from(rows))
                .and_then(|cells| cells.checked_mul(cell_bytes()?))
                .and_then(|bytes| total.checked_add(bytes))
                .ok_or(ContractError::ArithmeticOverflow)?;
        }
        Ok(total <= self.limit_bytes)
    }

    /// Builds the track for `key` until `goal` frames are complete or `budget` source pixels
    /// are spent, replacing a track with another key first. Returns the completed frame count.
    ///
    /// # Errors
    ///
    /// Returns the sampling task's cancellation, stale-generation or arithmetic error, a
    /// geometry error from the filter, or [`ContractError::ResourceLimitExceeded`] when the
    /// next grid would take the track past its byte limit. The completed prefix is kept.
    pub(super) fn advance(
        &mut self,
        key: TrackKey,
        frames: &[FrameSlot],
        generation: Generation,
        budget: u64,
        goal: usize,
    ) -> Result<usize, SessionError> {
        if self.matching(key).is_none() {
            self.current = Some(TemporalTrack::new(key));
        }
        let limit = self.limit_bytes;
        let Some(track) = self.current.as_mut() else {
            return Err(SessionError::Interrupted);
        };
        track.advance(frames, generation, budget, goal, limit)
    }

    /// Drops the held track and every grid and pending task in it.
    pub(super) fn release(&mut self) {
        self.current = None;
    }

    /// Drops the in-flight sampling task of a cancelled or superseded job; completed frames stay.
    pub(super) fn discard_pending(&mut self) {
        if let Some(track) = self.current.as_mut() {
            track.pending = None;
        }
    }

    #[cfg(test)]
    pub(super) fn set_limit_bytes(&mut self, limit_bytes: u64) {
        self.limit_bytes = limit_bytes;
    }

    #[cfg(test)]
    pub(super) fn retained_bytes(&self) -> u64 {
        self.current.as_ref().map_or(0, |track| track.bytes)
    }

    #[cfg(test)]
    pub(super) fn has_pending(&self) -> bool {
        self.current
            .as_ref()
            .is_some_and(|track| track.pending.is_some())
    }
}
