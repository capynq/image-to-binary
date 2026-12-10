//! Preview and export settings, validated against the shared engine bounds.

use image_to_binary_core::{
    ContractError, RenderMode, Sampling, MAX_CELL_SIZE, MAX_CONTRAST, MAX_FONT_SIZE, MIN_CELL_SIZE,
    MIN_CONTRAST, MIN_FONT_SIZE,
};
use image_to_binary_processing::{RenderStyle, TemporalFilter};

use super::error::SessionError;

/// Validated render settings shared by preview and export.
///
/// Invariants: the cell size is within `MIN_CELL_SIZE..=MAX_CELL_SIZE` and the font size
/// within `MIN_FONT_SIZE..=MAX_FONT_SIZE`. Every `u8` threshold is valid. A mode other
/// than `Binary` is only ever paired with `Sampling::Average`. The style's contrast lies in
/// `MIN_CONTRAST..=MAX_CONTRAST`. The style never changes the sampling, so it never changes the
/// cache key of a sampled grid. The temporal filter changes no sampling either: it only decides
/// whether an animation reads its frames through the session's temporal track, and a still source
/// ignores it.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct PreviewSettings {
    pub(super) cell_size: u8,
    pub(super) font_size: u8,
    pub(super) threshold: u8,
    pub(super) sampling: Sampling,
    pub(super) mode: RenderMode,
    pub(super) style: RenderStyle,
    pub(super) temporal: TemporalFilter,
}

impl PreviewSettings {
    /// Validates the settings with the classic binary mode.
    ///
    /// # Errors
    ///
    /// Returns [`SessionError::SettingOutOfRange`] for a cell or font size outside its range.
    pub fn new(
        cell_size: u8,
        font_size: u8,
        threshold: u8,
        sampling: Sampling,
    ) -> Result<Self, SessionError> {
        if !(MIN_CELL_SIZE..=MAX_CELL_SIZE).contains(&cell_size) {
            return Err(SessionError::SettingOutOfRange {
                setting: "cellSize",
                min: MIN_CELL_SIZE,
                max: MAX_CELL_SIZE,
            });
        }
        if !(MIN_FONT_SIZE..=MAX_FONT_SIZE).contains(&font_size) {
            return Err(SessionError::SettingOutOfRange {
                setting: "fontSize",
                min: MIN_FONT_SIZE,
                max: MAX_FONT_SIZE,
            });
        }
        Ok(Self {
            cell_size,
            font_size,
            threshold,
            sampling,
            mode: RenderMode::Binary,
            style: RenderStyle::default(),
            temporal: TemporalFilter::identity(),
        })
    }

    /// Returns the glyph selection shared by preview and export.
    #[must_use]
    pub const fn mode(&self) -> RenderMode {
        self.mode
    }

    /// Returns these settings with `mode` selected.
    ///
    /// # Errors
    ///
    /// Returns [`SessionError::Contract`] with `InvalidSettings` when `mode` is `Ascii`,
    /// `Block` or `Contour` and the sampling is not `Average`.
    pub fn with_mode(self, mode: RenderMode) -> Result<Self, SessionError> {
        if mode != RenderMode::Binary && self.sampling != Sampling::Average {
            return Err(ContractError::InvalidSettings("render mode sampling").into());
        }
        Ok(Self { mode, ..self })
    }

    /// Returns the colour and tone style shared by preview and export.
    #[must_use]
    pub const fn style(&self) -> RenderStyle {
        self.style
    }

    /// Returns these settings with `style` applied.
    ///
    /// # Errors
    ///
    /// Returns [`SessionError::Contract`] with `InvalidSettings` when the contrast lies outside
    /// `MIN_CONTRAST..=MAX_CONTRAST`.
    pub fn with_style(self, style: RenderStyle) -> Result<Self, SessionError> {
        if !(MIN_CONTRAST..=MAX_CONTRAST).contains(&style.contrast) {
            return Err(ContractError::InvalidSettings("contrast").into());
        }
        Ok(Self { style, ..self })
    }

    /// Returns the temporal filter applied across the frames of an animation.
    #[must_use]
    pub const fn temporal(&self) -> TemporalFilter {
        self.temporal
    }

    /// Returns these settings with `temporal` applied. The default is the identity filter,
    /// which keeps every animation frame on the per-frame sampling path.
    #[must_use]
    pub const fn with_temporal(self, temporal: TemporalFilter) -> Self {
        Self { temporal, ..self }
    }
}
