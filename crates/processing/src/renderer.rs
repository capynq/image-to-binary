//! Deterministic glyph and block rasterization over an immutable sampled grid.

use std::collections::{HashMap, VecDeque};
use std::fmt;
use std::ops::Range;
use std::sync::Arc;

use fontdue::{Font, FontSettings};
use image_to_binary_core::{
    Cancellation, ContractError, Generation, Progress, Ramp, RenderMode, Sampling, MAX_CELL_SIZE,
    MAX_CONTRAST, MAX_FONT_SIZE, MAX_SOURCE_CELL_HEIGHT, MIN_CELL_SIZE, MIN_CONTRAST,
    MIN_FONT_SIZE,
};

use crate::style::{matte, mix, toned_luma};
use crate::{ColorMode, RenderStyle, Rgb, SampleCell};

const FONT_BYTES: &[u8] = include_bytes!("../../../assets/fonts/IBMPlexMono-Regular.ttf");
const DEFAULT_CACHE_BYTES: u64 = 8 * 1024 * 1024;
const DEFAULT_OUTPUT_BYTES: u64 = 256 * 1024 * 1024;
const ALPHA_SCALE: u32 = 255;
const BLOCK_SCALE: u32 = 100;
const GLYPH_SLOTS: usize = 128;
/// Minimum Sobel magnitude, `|gx| + |gy|` over toned luma, at which a contour cell draws an
/// edge stroke; a step of 64 luma levels across one cell boundary reaches it.
const CONTOUR_EDGE: u32 = 256;
const CONTOUR_SPLIT_SCALE: u32 = 100_000;
const CONTOUR_TAN_22_5: u32 = 41_421;
const BLOCK_LEVELS: [(char, u8); 5] = [
    (' ', 0),
    ('\u{2591}', 25),
    ('\u{2592}', 50),
    ('\u{2593}', 75),
    ('\u{2588}', 100),
];

/// Maximum RGBA8 bytes one [`Renderer::render_rows`] call may allocate.
///
/// This ceiling applies independently of [`RenderOptions::max_output_bytes`];
/// the stricter of the two limits is enforced.
pub const MAX_RENDER_ROW_BYTES: u64 = 64 * 1024 * 1024;

/// Maximum worst-case UTF-8 bytes one [`Renderer::text_rows`] call may reserve.
///
/// The stricter of this ceiling and [`RenderOptions::max_output_bytes`] applies.
pub const MAX_TEXT_ROW_BYTES: u64 = 16 * 1024 * 1024;

/// Upper bound on the UTF-8 length of any character [`cell_glyph`] and
/// [`grid_glyph`] return.
///
/// Printable ASCII ramps, binary digits and contour strokes take one byte; block
/// characters take three. Batch sizing uses this bound so a batch never exceeds its byte ceiling.
pub const MAX_TEXT_GLYPH_BYTES: usize = 3;

/// Returns the checked RGBA8 byte size of a pixel region within both limits.
fn checked_row_budget(
    width: u32,
    height: u32,
    max_output_bytes: u64,
) -> Result<u64, ContractError> {
    let bytes = rgba_bytes(width, height)?;
    if bytes > max_output_bytes || bytes > MAX_RENDER_ROW_BYTES {
        return Err(ContractError::ResourceLimitExceeded);
    }
    Ok(bytes)
}

fn rgba_bytes(width: u32, height: u32) -> Result<u64, ContractError> {
    u64::from(width)
        .checked_mul(u64::from(height))
        .and_then(|value| value.checked_mul(4))
        .ok_or(ContractError::ArithmeticOverflow)
}

fn zeroed_pixels(bytes: u64) -> Result<Vec<u8>, ContractError> {
    let count = usize::try_from(bytes).map_err(|_| ContractError::ResourceLimitExceeded)?;
    let mut pixels = Vec::new();
    pixels
        .try_reserve_exact(count)
        .map_err(|_| ContractError::ResourceLimitExceeded)?;
    pixels.resize(count, 0);
    Ok(pixels)
}

/// Errors returned by the renderer before a frame is exposed to callers.
#[derive(Debug)]
pub enum RenderError {
    /// A public rendering value is outside its contract.
    Contract(ContractError),
    /// The bundled font could not be parsed.
    InvalidFont(String),
}

impl fmt::Display for RenderError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Contract(error) => error.fmt(formatter),
            Self::InvalidFont(error) => write!(formatter, "bundled font is invalid: {error}"),
        }
    }
}

impl std::error::Error for RenderError {}

impl From<ContractError> for RenderError {
    fn from(error: ContractError) -> Self {
        Self::Contract(error)
    }
}

/// Immutable settings for one rendering pass.
///
/// `mode` other than [`RenderMode::Binary`] requires [`Sampling::Average`];
/// the classic compatibility preset is `Binary` with [`Sampling::Classic`].
/// `style` is applied at render time and never changes a sampled grid. Every
/// public field is validated by the render entry points, which reject values
/// outside the shared bounds in `image_to_binary_core`.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct RenderOptions {
    /// Source cell size and output tile size in pixels.
    pub cell_size: u8,
    /// Font size in pixels before preview fitting.
    pub font_size: u8,
    /// Toned luminance below this value selects `1` in binary mode.
    pub threshold: u8,
    /// Sampling geometry used to produce the supplied grid.
    pub sampling: Sampling,
    /// Glyph selection applied to every sampled cell.
    pub mode: RenderMode,
    /// Maximum owned output bytes.
    pub max_output_bytes: u64,
    /// Colour, contrast, and invert controls applied after sampling.
    pub style: RenderStyle,
}

impl Default for RenderOptions {
    fn default() -> Self {
        Self {
            cell_size: 20,
            font_size: 20,
            threshold: 128,
            sampling: Sampling::Classic,
            mode: RenderMode::Binary,
            max_output_bytes: DEFAULT_OUTPUT_BYTES,
            style: RenderStyle::default(),
        }
    }
}

impl RenderOptions {
    fn validate(self) -> Result<(), RenderError> {
        if !(MIN_CELL_SIZE..=MAX_CELL_SIZE).contains(&self.cell_size) {
            return Err(ContractError::InvalidSettings("cell_size").into());
        }
        if !(MIN_FONT_SIZE..=MAX_FONT_SIZE).contains(&self.font_size) {
            return Err(ContractError::InvalidSettings("font_size").into());
        }
        if !(MIN_CONTRAST..=MAX_CONTRAST).contains(&self.style.contrast) {
            return Err(ContractError::InvalidSettings("contrast").into());
        }
        if self.max_output_bytes == 0 {
            return Err(ContractError::InvalidSettings("output limit").into());
        }
        if self.mode != RenderMode::Binary && self.sampling != Sampling::Average {
            return Err(ContractError::InvalidSettings("render mode sampling").into());
        }
        Ok(())
    }
}

/// Maps one sampled cell to the character selected by `options.mode`.
///
/// Every mode reads the luminance from [`toned_luma`], so contrast and invert
/// apply uniformly. This decides a cell from its own value only. Binary
/// delegates its decision to the single threshold comparison in
/// `SampleCell::binary`. Ascii and Block pick a level with
/// `(toned * (levels - 1) + 127) / 255`, which rounds to the nearest level and is
/// non-decreasing in the toned value. Later ramp entries carry more ink, so
/// brighter cells select later entries on the dark default background. Block
/// levels run from space to full block. Contour has no neighbours here, so it
/// returns the [`Ramp::CONTOUR_FLAT`] level that [`grid_glyph`] uses on flat areas.
///
/// Output paths that hold a grid call [`grid_glyph`], which agrees with this
/// function for every mode except Contour.
#[must_use]
pub fn cell_glyph(cell: SampleCell, options: &RenderOptions) -> char {
    let toned = toned_luma(cell, options);
    match options.mode {
        RenderMode::Binary => char::from(SampleCell::binary(toned, options.threshold)),
        RenderMode::Ascii(ramp) => ramp_glyph(toned, &ramp),
        RenderMode::Block => {
            let index = level_index(usize::from(toned), BLOCK_LEVELS.len());
            BLOCK_LEVELS.get(index).map_or(' ', |(glyph, _)| *glyph)
        }
        RenderMode::Contour => ramp_glyph(toned, &Ramp::CONTOUR_FLAT),
    }
}

/// Maps the cell at column `x`, row `y` of `grid` to its output character.
///
/// This is the single glyph decision for preview, PNG, text and GIF output.
/// Binary, Ascii and Block return [`cell_glyph`] of the cell, so their output is
/// independent of the neighbours. Contour runs a 3x3 Sobel filter over the
/// toned luma of the cell and its eight neighbours, clamping coordinates to the
/// grid border, so contrast and invert apply before the filter. With
/// `gx`, `gy` the integer horizontal and vertical responses (screen
/// coordinates, y down) and magnitude `|gx| + |gy|`: when the magnitude reaches
/// the contour edge level the result is the stroke along the edge, which is
/// perpendicular to the gradient. A gradient within 22.5 degrees of the
/// horizontal axis gives `|`, within 22.5 degrees of the vertical axis gives
/// `-`, and a diagonal one gives `/` when `gx * gy > 0` and `\` otherwise.
/// Weaker magnitudes give the [`Ramp::CONTOUR_FLAT`] level of the toned luma, a ramp with no
/// stroke character, so a stroke is never read as a tone.
/// Inverting the tone negates `gx` and `gy`, which changes no stroke.
///
/// Returns a space when `(x, y)` lies outside `grid`. Output is a single ASCII
/// character for Contour, so [`MAX_TEXT_GLYPH_BYTES`] covers it.
#[must_use]
pub fn grid_glyph(grid: &crate::SampleGrid, x: u32, y: u32, options: &RenderOptions) -> char {
    let Some(cell) = grid.cell(x, y) else {
        return ' ';
    };
    if options.mode != RenderMode::Contour {
        return cell_glyph(cell, options);
    }
    let (gx, gy) = sobel(grid, x, y, options);
    if gx.unsigned_abs() + gy.unsigned_abs() < CONTOUR_EDGE {
        return cell_glyph(cell, options);
    }
    edge_stroke(gx, gy)
}

fn ramp_glyph(toned: u8, ramp: &Ramp) -> char {
    let index = level_index(usize::from(toned), ramp.len());
    ramp.as_bytes().get(index).copied().map_or(' ', char::from)
}

/// Returns the Sobel responses of the toned luma around `(x, y)`, with
/// neighbours clamped to the grid border. Each response is within `-1020..=1020`,
/// so the plain `i32` arithmetic cannot overflow.
fn sobel(grid: &crate::SampleGrid, x: u32, y: u32, options: &RenderOptions) -> (i32, i32) {
    let columns = [
        x.saturating_sub(1),
        x,
        x.saturating_add(1).min(grid.width().saturating_sub(1)),
    ];
    let rows = [
        y.saturating_sub(1),
        y,
        y.saturating_add(1).min(grid.height().saturating_sub(1)),
    ];
    let tone = |column: u32, row: u32| -> i32 {
        grid.cell(column, row)
            .map_or(0, |cell| i32::from(toned_luma(cell, options)))
    };
    let at = |row: usize, column: usize| tone(columns[column], rows[row]);
    let gx = (at(0, 2) + 2 * at(1, 2) + at(2, 2)) - (at(0, 0) + 2 * at(1, 0) + at(2, 0));
    let gy = (at(2, 0) + 2 * at(2, 1) + at(2, 2)) - (at(0, 0) + 2 * at(0, 1) + at(0, 2));
    (gx, gy)
}

/// Returns the stroke perpendicular to the gradient `(gx, gy)`, splitting the
/// four directions at 22.5 degrees with integer comparisons. Magnitudes are at
/// most 1020, so the products with the 100,000 scale fit in `u32`.
fn edge_stroke(gx: i32, gy: i32) -> char {
    let horizontal = gx.unsigned_abs();
    let vertical = gy.unsigned_abs();
    if vertical * CONTOUR_SPLIT_SCALE <= horizontal * CONTOUR_TAN_22_5 {
        '|'
    } else if horizontal * CONTOUR_SPLIT_SCALE <= vertical * CONTOUR_TAN_22_5 {
        '-'
    } else if gx * gy > 0 {
        '/'
    } else {
        '\\'
    }
}

/// Returns the worst-case UTF-8 bytes of one text row: every cell at the
/// maximum glyph length plus its LF.
fn text_row_bound(grid: &crate::SampleGrid) -> Result<u64, ContractError> {
    let overflow = || ContractError::ArithmeticOverflow;
    let glyph_bytes = u64::try_from(MAX_TEXT_GLYPH_BYTES).map_err(|_| overflow())?;
    u64::from(grid.width())
        .checked_mul(glyph_bytes)
        .and_then(|bytes| bytes.checked_add(1))
        .ok_or_else(overflow)
}

fn level_index(luma: usize, levels: usize) -> usize {
    luma.saturating_mul(levels.saturating_sub(1))
        .saturating_add(127)
        / 255
}

fn block_coverage(glyph: char) -> u8 {
    BLOCK_LEVELS
        .iter()
        .find(|(level, _)| *level == glyph)
        .map_or(0, |(_, coverage)| *coverage)
}

/// Owned RGBA8 output with dimensions checked before allocation.
#[derive(Debug, Eq, PartialEq)]
pub struct RenderedFrame {
    width: u32,
    height: u32,
    pixels: Vec<u8>,
}

/// Result of one bounded preview rendering call.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum PreviewAdvance {
    InProgress(Progress),
    Completed(Progress),
}

#[derive(Debug)]
struct PreviewRaster {
    width: u32,
    height: u32,
    export_width: u32,
    export_height: u32,
    tile: TileGeometry,
    options: RenderOptions,
    palette: GlyphPalette,
    glyphs: GlyphRow,
    progress: Progress,
    pixels: Vec<u8>,
}

/// Lazily decided glyphs of one source-grid row, so each cell is decided once per preview pass
/// however many output pixels it covers.
#[derive(Debug)]
struct GlyphRow {
    row: Option<u32>,
    glyphs: Vec<Option<char>>,
}

impl GlyphRow {
    fn new(columns: u32) -> Result<Self, ContractError> {
        let columns = usize::try_from(columns).map_err(|_| ContractError::ArithmeticOverflow)?;
        let mut glyphs = Vec::new();
        glyphs
            .try_reserve_exact(columns)
            .map_err(|_| ContractError::ResourceLimitExceeded)?;
        glyphs.resize(columns, None);
        Ok(Self { row: None, glyphs })
    }

    fn glyph(
        &mut self,
        grid: &crate::SampleGrid,
        column: u32,
        row: u32,
        options: &RenderOptions,
    ) -> char {
        if self.row != Some(row) {
            self.row = Some(row);
            self.glyphs.fill(None);
        }
        let slot = usize::try_from(column)
            .ok()
            .and_then(|index| self.glyphs.get_mut(index));
        match slot {
            Some(slot) => *slot.get_or_insert_with(|| grid_glyph(grid, column, row, options)),
            None => grid_glyph(grid, column, row, options),
        }
    }
}

/// Owned resumable preview rendering task over an immutable sampled grid.
#[derive(Debug)]
pub struct PreviewTask {
    grid: Arc<crate::SampleGrid>,
    raster: PreviewRaster,
    cancellation: Cancellation,
    failed: Option<ContractError>,
}

/// Output cell size in pixels for one rendering pass.
#[derive(Clone, Copy, Debug)]
struct TileGeometry {
    width: u32,
    height: u32,
}

impl RenderedFrame {
    pub(crate) fn from_rgba(
        width: u32,
        height: u32,
        pixels: Vec<u8>,
    ) -> Result<Self, ContractError> {
        let expected = rgba_bytes(width, height)?;
        if width == 0 || height == 0 || u64::try_from(pixels.len()).ok() != Some(expected) {
            return Err(ContractError::InvalidDimensions);
        }
        Ok(Self {
            width,
            height,
            pixels,
        })
    }
    /// Returns output width in pixels.
    #[must_use]
    pub const fn width(&self) -> u32 {
        self.width
    }
    /// Returns output height in pixels.
    #[must_use]
    pub const fn height(&self) -> u32 {
        self.height
    }
    /// Borrows the owned RGBA8 pixels.
    #[must_use]
    pub fn pixels(&self) -> &[u8] {
        &self.pixels
    }
    /// Consumes the frame and returns its RGBA8 pixels without copying.
    #[must_use]
    pub fn into_pixels(self) -> Vec<u8> {
        self.pixels
    }
}

/// Bounded glyph-cache accounting for diagnostics and acceptance checks.
///
/// `rasterized` counts every font rasterization, including uncached ones, so
/// callers can prove that a settings change reused existing glyph masks.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct RendererCacheStats {
    entries: usize,
    bytes: u64,
    capacity: u64,
    rasterized: u64,
}

/// Geometry for the non-classic font-aspect-corrected sampling preset.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct AspectGeometry {
    /// Horizontal source-cell width in source pixels.
    pub source_cell_width: u8,
    /// Rounded vertical source-cell height in source pixels.
    pub source_cell_height: u16,
    /// Output glyph-cell width in pixels.
    pub output_cell_width: u16,
    /// Output glyph-cell height in pixels.
    pub output_cell_height: u16,
}

impl RendererCacheStats {
    #[must_use]
    pub const fn entries(self) -> usize {
        self.entries
    }
    #[must_use]
    pub const fn bytes(self) -> u64 {
        self.bytes
    }
    #[must_use]
    pub const fn capacity(self) -> u64 {
        self.capacity
    }
    /// Returns the number of font rasterizations performed by this renderer.
    #[must_use]
    pub const fn rasterized(self) -> u64 {
        self.rasterized
    }
}

#[derive(Clone, Copy, Debug, Eq, Hash, PartialEq)]
struct GlyphKey {
    character: char,
    size_bits: u32,
}

#[derive(Clone, Debug)]
struct GlyphMask {
    width: usize,
    height: usize,
    xmin: i32,
    ymin: i32,
    bitmap: Vec<u8>,
    bytes: u64,
}

#[derive(Debug)]
struct GlyphAtlas {
    entries: HashMap<GlyphKey, Arc<GlyphMask>>,
    order: VecDeque<GlyphKey>,
    bytes: u64,
    capacity: u64,
    rasterized: u64,
}

impl GlyphAtlas {
    fn new(capacity: u64) -> Self {
        Self {
            entries: HashMap::new(),
            order: VecDeque::new(),
            bytes: 0,
            capacity,
            rasterized: 0,
        }
    }

    fn get(
        &mut self,
        font: &Font,
        character: char,
        size: f32,
    ) -> Result<Arc<GlyphMask>, RenderError> {
        let key = GlyphKey {
            character,
            size_bits: size.to_bits(),
        };
        if self.entries.contains_key(&key) {
            self.order.retain(|item| *item != key);
            self.order.push_back(key);
            return self
                .entries
                .get(&key)
                .cloned()
                .ok_or(ContractError::ArithmeticOverflow.into());
        }
        self.rasterized = self
            .rasterized
            .checked_add(1)
            .ok_or(ContractError::ArithmeticOverflow)?;
        let (metrics, bitmap) = font.rasterize(character, size);
        let bytes =
            u64::try_from(bitmap.capacity()).map_err(|_| ContractError::ArithmeticOverflow)?;
        if self.capacity != 0 && bytes <= self.capacity {
            while self.bytes > self.capacity - bytes {
                if let Some(old) = self.order.pop_front() {
                    if let Some(entry) = self.entries.remove(&old) {
                        self.bytes = self
                            .bytes
                            .checked_sub(entry.bytes)
                            .ok_or(ContractError::ArithmeticOverflow)?;
                    }
                } else {
                    break;
                }
            }
            self.bytes = self
                .bytes
                .checked_add(bytes)
                .ok_or(ContractError::ArithmeticOverflow)?;
            self.order.push_back(key);
            let mask = Arc::new(GlyphMask {
                width: metrics.width,
                height: metrics.height,
                xmin: metrics.xmin,
                ymin: metrics.ymin,
                bitmap,
                bytes,
            });
            self.entries.insert(key, Arc::clone(&mask));
            return Ok(mask);
        }
        Ok(Arc::new(GlyphMask {
            width: metrics.width,
            height: metrics.height,
            xmin: metrics.xmin,
            ymin: metrics.ymin,
            bitmap,
            bytes,
        }))
    }
}

/// Glyph masks needed by one rendering pass, indexed by ASCII code.
///
/// Holding `Arc` handles keeps a pass's masks alive independently of cache
/// eviction; the bounded atlas still governs what is retained between passes.
#[derive(Debug)]
struct GlyphPalette {
    masks: Vec<Option<Arc<GlyphMask>>>,
}

impl GlyphPalette {
    fn get(&self, glyph: char) -> Result<&GlyphMask, ContractError> {
        self.masks
            .get(palette_slot(glyph)?)
            .and_then(Option::as_ref)
            .map(Arc::as_ref)
            .ok_or(ContractError::InvalidSettings("glyph palette"))
    }
}

fn palette_slot(glyph: char) -> Result<usize, ContractError> {
    usize::try_from(u32::from(glyph))
        .ok()
        .filter(|slot| *slot < GLYPH_SLOTS)
        .ok_or(ContractError::InvalidSettings("glyph palette"))
}

/// Owns the parsed bundled font and private bounded glyph masks.
#[derive(Debug)]
pub struct Renderer {
    font: Font,
    atlas: GlyphAtlas,
}

impl Renderer {
    fn validate_grid(
        &self,
        grid: &crate::SampleGrid,
        options: RenderOptions,
    ) -> Result<(), RenderError> {
        if grid.sampling() != options.sampling || grid.source_cell_width() != options.cell_size {
            return Err(ContractError::InvalidSettings("sampling geometry").into());
        }
        match options.sampling {
            Sampling::Classic if grid.source_cell_height() != u32::from(options.cell_size) => {
                Err(ContractError::InvalidSettings("sampling geometry").into())
            }
            Sampling::Average => {
                let geometry = self.aspect_geometry(options.cell_size, options.font_size)?;
                if grid.source_cell_height() != u32::from(geometry.source_cell_height) {
                    return Err(ContractError::InvalidSettings("sampling geometry").into());
                }
                Ok(())
            }
            Sampling::Classic => Ok(()),
        }
    }

    /// Creates a renderer using the bundled IBM Plex Mono font.
    ///
    /// # Errors
    ///
    /// Returns [`RenderError::InvalidFont`] if the embedded font is malformed.
    pub fn new() -> Result<Self, RenderError> {
        let font = Font::from_bytes(FONT_BYTES, FontSettings::default())
            .map_err(|error| RenderError::InvalidFont(error.to_string()))?;
        Ok(Self {
            font,
            atlas: GlyphAtlas::new(DEFAULT_CACHE_BYTES),
        })
    }

    /// Creates a renderer with an explicit glyph-mask byte ceiling.
    ///
    /// # Errors
    ///
    /// Returns [`RenderError::InvalidFont`] if the embedded font is malformed.
    pub fn with_cache_capacity(capacity: u64) -> Result<Self, RenderError> {
        let mut renderer = Self::new()?;
        renderer.atlas = GlyphAtlas::new(capacity);
        Ok(renderer)
    }

    /// Returns private cache accounting without exposing cache entries.
    #[must_use]
    pub fn cache_stats(&self) -> RendererCacheStats {
        RendererCacheStats {
            entries: self.atlas.entries.len(),
            bytes: self.atlas.bytes,
            capacity: self.atlas.capacity,
            rasterized: self.atlas.rasterized,
        }
    }

    /// Measures the bundled monospace advance and line height for new presets.
    ///
    /// Classic rendering does not use this geometry. The returned source-cell
    /// height is rounded and bounded for rectangular average sampling; callers
    /// should expect at most one source-cell of aspect-ratio edge rounding.
    ///
    /// # Errors
    ///
    /// Returns [`RenderError::Contract`] when either input is outside its range.
    #[allow(
        clippy::cast_precision_loss,
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss
    )]
    pub fn aspect_geometry(
        &self,
        cell_width: u8,
        font_size: u8,
    ) -> Result<AspectGeometry, RenderError> {
        if !(MIN_CELL_SIZE..=MAX_CELL_SIZE).contains(&cell_width) {
            return Err(ContractError::InvalidSettings("cell_size").into());
        }
        if !(MIN_FONT_SIZE..=MAX_FONT_SIZE).contains(&font_size) {
            return Err(ContractError::InvalidSettings("font_size").into());
        }
        let size = f32::from(font_size);
        let (metrics, _) = self.font.rasterize('0', size);
        let line_height = self
            .font
            .horizontal_line_metrics(size)
            .map_or(metrics.height as f32, |value| value.new_line_size);
        let advance = metrics.advance_width.max(1.0);
        let source_height = (f32::from(cell_width) * line_height / advance)
            .round()
            .clamp(1.0, f32::from(MAX_SOURCE_CELL_HEIGHT)) as u16;
        let output_height = line_height.round().clamp(1.0, f32::from(u16::MAX)) as u16;
        Ok(AspectGeometry {
            source_cell_width: cell_width,
            source_cell_height: source_height,
            output_cell_width: metrics.advance_width.round().max(1.0) as u16,
            output_cell_height: output_height,
        })
    }

    /// Renders a complete RGBA8 frame from the caller-owned source grid.
    ///
    /// # Errors
    ///
    /// Returns a contract error when settings, dimensions, or output allocation
    /// exceed their configured limits.
    pub fn render(
        &mut self,
        grid: &crate::SampleGrid,
        options: RenderOptions,
    ) -> Result<RenderedFrame, RenderError> {
        options.validate()?;
        self.validate_grid(grid, options)?;
        let tile = self.tile_geometry(options)?;
        let width = grid
            .width()
            .checked_mul(tile.width)
            .ok_or(ContractError::ArithmeticOverflow)?;
        let height = grid
            .height()
            .checked_mul(tile.height)
            .ok_or(ContractError::ArithmeticOverflow)?;
        let bytes = rgba_bytes(width, height)?;
        if bytes > options.max_output_bytes {
            return Err(ContractError::ResourceLimitExceeded.into());
        }
        let mut pixels = zeroed_pixels(bytes)?;
        let palette = self.glyph_palette(grid, 0..grid.height(), options)?;
        let composition = Composition {
            grid,
            options,
            palette: &palette,
            tile,
        };
        let frame_width = usize::try_from(width).map_err(|_| ContractError::ArithmeticOverflow)?;
        for row in 0..grid.height() {
            composition.paint_row(row, row, frame_width, &mut pixels)?;
        }
        Ok(RenderedFrame {
            width,
            height,
            pixels,
        })
    }

    /// Renders a bounded preview while preserving the source grid geometry.
    ///
    /// # Errors
    ///
    /// Returns a contract error when settings, dimensions, or output allocation
    /// exceed their configured limits.
    pub fn render_preview(
        &mut self,
        grid: &crate::SampleGrid,
        options: RenderOptions,
    ) -> Result<RenderedFrame, RenderError> {
        options.validate()?;
        self.validate_grid(grid, options)?;
        let raster = self.preview_raster(grid, options)?;
        let mut raster = raster;
        raster.advance(grid, u64::MAX)?;
        Ok(raster.finish())
    }

    /// Creates an owned resumable preview task for one generation.
    ///
    /// Grid validation, output reservation, and glyph rasterization happen
    /// synchronously. Those setup operations cannot be preempted; each later
    /// advance processes at most its requested number of output pixels.
    ///
    /// # Errors
    ///
    /// Returns a contract error when settings, dimensions, or output allocation
    /// exceed their configured limits.
    pub fn preview_task(
        &mut self,
        grid: Arc<crate::SampleGrid>,
        options: RenderOptions,
        generation: Generation,
    ) -> Result<PreviewTask, RenderError> {
        options.validate()?;
        self.validate_grid(&grid, options)?;
        let raster = self.preview_raster(&grid, options)?;
        Ok(PreviewTask {
            grid,
            raster,
            cancellation: Cancellation::new(generation),
            failed: None,
        })
    }

    fn preview_raster(
        &mut self,
        grid: &crate::SampleGrid,
        options: RenderOptions,
    ) -> Result<PreviewRaster, RenderError> {
        let tile = self.tile_geometry(options)?;
        let export_width = u64::from(grid.width())
            .checked_mul(u64::from(tile.width))
            .ok_or(ContractError::ArithmeticOverflow)?;
        let export_height = u64::from(grid.height())
            .checked_mul(u64::from(tile.height))
            .ok_or(ContractError::ArithmeticOverflow)?;
        let longest = export_width.max(export_height);
        let target_width = if longest > 1600 {
            export_width.saturating_mul(1600) / longest
        } else {
            export_width
        };
        let target_height = if longest > 1600 {
            export_height.saturating_mul(1600) / longest
        } else {
            export_height
        };
        let width =
            u32::try_from(target_width.max(1)).map_err(|_| ContractError::ResourceLimitExceeded)?;
        let height = u32::try_from(target_height.max(1))
            .map_err(|_| ContractError::ResourceLimitExceeded)?;
        let export_width =
            u32::try_from(export_width).map_err(|_| ContractError::ResourceLimitExceeded)?;
        let export_height =
            u32::try_from(export_height).map_err(|_| ContractError::ResourceLimitExceeded)?;
        let bytes = rgba_bytes(width, height)?;
        if bytes > options.max_output_bytes {
            return Err(ContractError::ResourceLimitExceeded.into());
        }
        let mut pixels = Vec::new();
        pixels
            .try_reserve_exact(
                usize::try_from(bytes).map_err(|_| ContractError::ResourceLimitExceeded)?,
            )
            .map_err(|_| ContractError::ResourceLimitExceeded)?;
        let palette = self.glyph_palette(grid, 0..grid.height(), options)?;
        let total = u64::from(width)
            .checked_mul(u64::from(height))
            .ok_or(ContractError::ArithmeticOverflow)?;
        Ok(PreviewRaster {
            width,
            height,
            export_width,
            export_height,
            tile,
            options,
            palette,
            glyphs: GlyphRow::new(grid.width())?,
            progress: Progress::new(total)?,
            pixels,
        })
    }

    /// Renders a contiguous row batch for streaming encoders.
    ///
    /// `start` and `count` address source-grid rows. The returned buffer
    /// contains `count * output_cell_height` pixel rows laid out as RGBA8
    /// pixels with the full frame width. Concatenating batches that cover every
    /// row yields exactly the bytes of [`Renderer::render`].
    ///
    /// The buffer may not exceed [`MAX_RENDER_ROW_BYTES`] or
    /// `options.max_output_bytes`; both are checked before allocation.
    ///
    /// # Errors
    ///
    /// Returns [`ContractError::InvalidDimensions`] for a zero `count` or a
    /// range outside the grid, [`ContractError::ResourceLimitExceeded`] when the
    /// buffer exceeds either limit, or another contract error for invalid
    /// settings, grid geometry, or arithmetic overflow.
    pub fn render_rows(
        &mut self,
        grid: &crate::SampleGrid,
        options: RenderOptions,
        start: u32,
        count: u32,
    ) -> Result<Vec<u8>, RenderError> {
        options.validate()?;
        self.validate_grid(grid, options)?;
        if count == 0 {
            return Err(ContractError::InvalidDimensions.into());
        }
        let end = start
            .checked_add(count)
            .ok_or(ContractError::ArithmeticOverflow)?;
        if end > grid.height() {
            return Err(ContractError::InvalidDimensions.into());
        }
        let tile = self.tile_geometry(options)?;
        let width = grid
            .width()
            .checked_mul(tile.width)
            .ok_or(ContractError::ArithmeticOverflow)?;
        let height = count
            .checked_mul(tile.height)
            .ok_or(ContractError::ArithmeticOverflow)?;
        let bytes = checked_row_budget(width, height, options.max_output_bytes)?;
        let mut pixels = zeroed_pixels(bytes)?;
        let palette = self.glyph_palette(grid, start..end, options)?;
        let composition = Composition {
            grid,
            options,
            palette: &palette,
            tile,
        };
        let frame_width = usize::try_from(width).map_err(|_| ContractError::ArithmeticOverflow)?;
        for source_row in start..end {
            composition.paint_row(source_row, source_row - start, frame_width, &mut pixels)?;
        }
        Ok(pixels)
    }

    /// Returns checked export dimensions without allocating a frame.
    ///
    /// # Errors
    ///
    /// Returns a contract error when grid geometry does not match options or
    /// the derived dimensions overflow.
    pub fn frame_dimensions(
        &self,
        grid: &crate::SampleGrid,
        options: RenderOptions,
    ) -> Result<(u32, u32), RenderError> {
        options.validate()?;
        self.validate_grid(grid, options)?;
        let tile = self.tile_geometry(options)?;
        Ok((
            grid.width()
                .checked_mul(tile.width)
                .ok_or(ContractError::ArithmeticOverflow)?,
            grid.height()
                .checked_mul(tile.height)
                .ok_or(ContractError::ArithmeticOverflow)?,
        ))
    }

    /// Renders grid rows `start..start + count` as UTF-8 text lines.
    ///
    /// Text format, which every adapter must reproduce byte for byte:
    /// - UTF-8, no BOM, LF (0x0A) only, never CR.
    /// - Exactly one line per grid row, exactly `grid.width()` characters per line.
    /// - Every line, INCLUDING the last, ends with one LF. Output is never empty because grids are at least one cell.
    /// - No metadata of any kind in the output: no header, dimensions, settings, or timestamp.
    /// - Spaces are preserved exactly, including trailing spaces on a line and lines of only spaces. Nothing is trimmed.
    /// - Each character comes from [`grid_glyph`] over the same grid and options as PNG export, so tone, invert, threshold, mode and ramp apply identically, and Contour strokes match the PNG. Colour has no effect on text.
    ///
    /// The buffer is reserved once at the worst-case size, `grid.width()` times
    /// [`MAX_TEXT_GLYPH_BYTES`] plus one LF per row, and that reservation may not
    /// exceed [`MAX_TEXT_ROW_BYTES`] or `options.max_output_bytes`. Actual output
    /// is never longer than the reservation and may be shorter for narrow glyphs.
    ///
    /// # Errors
    ///
    /// Returns [`ContractError::InvalidDimensions`] for a zero `count` or a range
    /// outside the grid, [`ContractError::ResourceLimitExceeded`] when the
    /// worst-case reservation exceeds either limit or cannot be reserved, and
    /// another contract error for invalid settings, grid geometry, or arithmetic
    /// overflow.
    pub fn text_rows(
        &self,
        grid: &crate::SampleGrid,
        options: RenderOptions,
        start: u32,
        count: u32,
    ) -> Result<Vec<u8>, RenderError> {
        options.validate()?;
        self.validate_grid(grid, options)?;
        if count == 0 {
            return Err(ContractError::InvalidDimensions.into());
        }
        let end = start
            .checked_add(count)
            .ok_or(ContractError::ArithmeticOverflow)?;
        if end > grid.height() {
            return Err(ContractError::InvalidDimensions.into());
        }
        let row_bytes = text_row_bound(grid)?;
        let worst_case = row_bytes
            .checked_mul(u64::from(count))
            .ok_or(ContractError::ArithmeticOverflow)?;
        let ceiling = MAX_TEXT_ROW_BYTES.min(options.max_output_bytes);
        if worst_case > ceiling {
            return Err(ContractError::ResourceLimitExceeded.into());
        }
        let capacity =
            usize::try_from(worst_case).map_err(|_| ContractError::ResourceLimitExceeded)?;
        let mut text = Vec::new();
        text.try_reserve_exact(capacity)
            .map_err(|_| ContractError::ResourceLimitExceeded)?;
        for row in start..end {
            for column in 0..grid.width() {
                let mut utf8 = [0; 4];
                text.extend_from_slice(
                    grid_glyph(grid, column, row, &options)
                        .encode_utf8(&mut utf8)
                        .as_bytes(),
                );
            }
            text.push(b'\n');
        }
        Ok(text)
    }

    fn tile_geometry(&self, options: RenderOptions) -> Result<TileGeometry, RenderError> {
        if options.sampling == Sampling::Average {
            let geometry = self.aspect_geometry(options.cell_size, options.font_size)?;
            Ok(TileGeometry {
                width: u32::from(geometry.output_cell_width),
                height: u32::from(geometry.output_cell_height),
            })
        } else {
            let cell = u32::from(options.cell_size);
            Ok(TileGeometry {
                width: cell,
                height: cell,
            })
        }
    }

    /// Fetches only the glyph masks that `rows` select, so cache traffic matches
    /// the characters a pass actually draws. Block mode draws no font glyphs.
    fn glyph_palette(
        &mut self,
        grid: &crate::SampleGrid,
        rows: Range<u32>,
        options: RenderOptions,
    ) -> Result<GlyphPalette, RenderError> {
        let mut required = [false; GLYPH_SLOTS];
        if options.mode != RenderMode::Block {
            for row in rows {
                for column in 0..grid.width() {
                    required[palette_slot(grid_glyph(grid, column, row, &options))?] = true;
                }
            }
        }
        let size = f32::from(options.font_size);
        let mut masks = vec![None; GLYPH_SLOTS];
        for (slot, needed) in required.iter().enumerate() {
            if *needed {
                let glyph = char::from(u8::try_from(slot).map_err(|_| ContractError::InvalidRamp)?);
                masks[slot] = Some(self.atlas.get(&self.font, glyph, size)?);
            }
        }
        Ok(GlyphPalette { masks })
    }
}

impl PreviewRaster {
    fn advance(
        &mut self,
        grid: &crate::SampleGrid,
        pixel_budget: u64,
    ) -> Result<(), ContractError> {
        let remaining = self.progress.total() - self.progress.completed();
        let count = pixel_budget.min(remaining);
        let width = u64::from(self.width);
        let composition = Composition {
            grid,
            options: self.options,
            palette: &self.palette,
            tile: self.tile,
        };
        for offset in 0..count {
            let position = self.progress.completed() + offset;
            let x =
                u32::try_from(position % width).map_err(|_| ContractError::ArithmeticOverflow)?;
            let y =
                u32::try_from(position / width).map_err(|_| ContractError::ArithmeticOverflow)?;
            let source_x = u32::try_from(
                (u64::from(x) * 2 + 1) * u64::from(self.export_width) / (2 * u64::from(self.width)),
            )
            .map_err(|_| ContractError::ArithmeticOverflow)?
            .min(self.export_width - 1);
            let source_y = u32::try_from(
                (u64::from(y) * 2 + 1) * u64::from(self.export_height)
                    / (2 * u64::from(self.height)),
            )
            .map_err(|_| ContractError::ArithmeticOverflow)?
            .min(self.export_height - 1);
            let pixel = composition.export_pixel(source_x, source_y, &mut self.glyphs)?;
            self.pixels.extend_from_slice(&pixel);
        }
        self.progress.advance(count)?;
        Ok(())
    }

    fn finish(self) -> RenderedFrame {
        RenderedFrame {
            width: self.width,
            height: self.height,
            pixels: self.pixels,
        }
    }
}

impl PreviewTask {
    /// Returns output pixels completed and the total preview pixel count.
    #[must_use]
    pub const fn progress(&self) -> Progress {
        self.raster.progress
    }

    /// Requests cancellation; the next call boundary discards partial pixels.
    pub fn cancel(&self) {
        self.cancellation.cancel();
    }

    /// Renders at most `pixel_budget` output pixels in row-major order.
    ///
    /// A zero budget is rejected without changing task state. Cancellation,
    /// stale generations, and internal rendering failures permanently
    /// invalidate the task and release its raster buffer.
    ///
    /// # Errors
    ///
    /// Returns [`ContractError::InvalidProgress`] for a zero budget, or a
    /// cancellation, generation, arithmetic, or grid contract error.
    pub fn advance(
        &mut self,
        pixel_budget: u64,
        current_generation: Generation,
    ) -> Result<PreviewAdvance, ContractError> {
        if pixel_budget == 0 {
            return Err(ContractError::InvalidProgress);
        }
        if let Some(error) = &self.failed {
            return Err(error.clone());
        }
        if let Err(error) = self.cancellation.check(current_generation) {
            self.failed = Some(error.clone());
            self.raster.pixels = Vec::new();
            return Err(error);
        }
        let result = self.raster.advance(&self.grid, pixel_budget);
        if let Err(error) = self.cancellation.check(current_generation) {
            self.failed = Some(error.clone());
            self.raster.pixels = Vec::new();
            return Err(error);
        }
        if let Err(error) = result {
            self.failed = Some(error.clone());
            self.raster.pixels = Vec::new();
            return Err(error);
        }
        Ok(
            if self.raster.progress.completed() == self.raster.progress.total() {
                PreviewAdvance::Completed(self.raster.progress)
            } else {
                PreviewAdvance::InProgress(self.raster.progress)
            },
        )
    }

    /// Consumes a complete, current-generation task into its rendered frame.
    ///
    /// # Errors
    ///
    /// Returns cancellation or stale-generation errors, or
    /// [`ContractError::InvalidProgress`] when rendering is incomplete. Returns
    /// a previously recorded terminal rendering error unchanged.
    pub fn finish(
        mut self,
        current_generation: Generation,
    ) -> Result<RenderedFrame, ContractError> {
        if let Some(error) = self.failed.take() {
            return Err(error);
        }
        if let Err(error) = self.cancellation.check(current_generation) {
            self.raster.pixels = Vec::new();
            return Err(error);
        }
        if self.raster.progress.completed() != self.raster.progress.total() {
            return Err(ContractError::InvalidProgress);
        }
        Ok(self.raster.finish())
    }
}

/// Borrowed inputs shared by every output path; each pixel is computed here alone.
#[derive(Clone, Copy)]
struct Composition<'a> {
    grid: &'a crate::SampleGrid,
    options: RenderOptions,
    palette: &'a GlyphPalette,
    tile: TileGeometry,
}

impl<'a> Composition<'a> {
    fn paint(self, cell: SampleCell, glyph: char) -> Result<CellPaint<'a>, ContractError> {
        let foreground = self.foreground(cell)?;
        match self.options.mode {
            RenderMode::Block => Ok(CellPaint::Block {
                coverage: block_coverage(glyph),
                foreground,
            }),
            RenderMode::Binary | RenderMode::Ascii(_) | RenderMode::Contour => {
                Ok(CellPaint::Glyph {
                    mask: self.palette.get(glyph)?,
                    foreground,
                })
            }
        }
    }

    fn foreground(self, cell: SampleCell) -> Result<Rgb, ContractError> {
        match self.options.style.color {
            ColorMode::Monochrome => Ok(self.options.style.foreground),
            ColorMode::Source => matte(cell.color(), self.options.style.background),
        }
    }

    fn export_pixel(self, x: u32, y: u32, glyphs: &mut GlyphRow) -> Result<[u8; 4], ContractError> {
        let column = x / self.tile.width;
        let row = y / self.tile.height;
        let cell = self
            .grid
            .cell(column, row)
            .ok_or(ContractError::InvalidDimensions)?;
        let glyph = glyphs.glyph(self.grid, column, row, &self.options);
        self.paint(cell, glyph)?.pixel(
            self.options.style.background,
            self.tile,
            x % self.tile.width,
            y % self.tile.height,
        )
    }

    fn paint_row(
        self,
        source_row: u32,
        output_row: u32,
        frame_width: usize,
        pixels: &mut [u8],
    ) -> Result<(), ContractError> {
        let top = output_row
            .checked_mul(self.tile.height)
            .ok_or(ContractError::ArithmeticOverflow)?;
        for column in 0..self.grid.width() {
            let cell = self
                .grid
                .cell(column, source_row)
                .ok_or(ContractError::InvalidDimensions)?;
            let glyph = grid_glyph(self.grid, column, source_row, &self.options);
            let paint = self.paint(cell, glyph)?;
            let background = self.options.style.background;
            let left = column
                .checked_mul(self.tile.width)
                .ok_or(ContractError::ArithmeticOverflow)?;
            for local_y in 0..self.tile.height {
                let y = top
                    .checked_add(local_y)
                    .ok_or(ContractError::ArithmeticOverflow)?;
                for local_x in 0..self.tile.width {
                    let x = left
                        .checked_add(local_x)
                        .ok_or(ContractError::ArithmeticOverflow)?;
                    let pixel = paint.pixel(background, self.tile, local_x, local_y)?;
                    let index = usize::try_from(y)
                        .ok()
                        .and_then(|row| row.checked_mul(frame_width))
                        .and_then(|offset| offset.checked_add(usize::try_from(x).ok()?))
                        .and_then(|pixel| pixel.checked_mul(4))
                        .ok_or(ContractError::ArithmeticOverflow)?;
                    let end = index
                        .checked_add(4)
                        .ok_or(ContractError::ArithmeticOverflow)?;
                    pixels
                        .get_mut(index..end)
                        .ok_or(ContractError::InvalidDimensions)?
                        .copy_from_slice(&pixel);
                }
            }
        }
        Ok(())
    }
}

/// Resolved paint for one sampled cell: a font mask or a block coverage percent,
/// plus the cell's opaque foreground colour.
#[derive(Clone, Copy)]
enum CellPaint<'a> {
    Glyph {
        mask: &'a GlyphMask,
        foreground: Rgb,
    },
    Block {
        coverage: u8,
        foreground: Rgb,
    },
}

impl CellPaint<'_> {
    fn pixel(
        self,
        background: Rgb,
        tile: TileGeometry,
        local_x: u32,
        local_y: u32,
    ) -> Result<[u8; 4], ContractError> {
        match self {
            Self::Glyph { mask, foreground } => blend(
                foreground,
                background,
                u32::from(glyph_alpha(mask, tile, local_x, local_y)?),
                ALPHA_SCALE,
            ),
            Self::Block {
                coverage,
                foreground,
            } => blend(foreground, background, u32::from(coverage), BLOCK_SCALE),
        }
    }
}

/// Mixes an opaque foreground over an opaque background at `coverage / scale`.
///
/// The result has alpha 255 and rounds half up, so zero coverage yields the exact
/// background and full coverage yields the exact foreground.
fn blend(
    foreground: Rgb,
    background: Rgb,
    coverage: u32,
    scale: u32,
) -> Result<[u8; 4], ContractError> {
    let [red, green, blue] = mix(foreground, background, coverage, scale)?;
    Ok([red, green, blue, u8::MAX])
}

fn glyph_alpha(mask: &GlyphMask, tile: TileGeometry, x: u32, y: u32) -> Result<u8, ContractError> {
    let mask_width = i64::try_from(mask.width).map_err(|_| ContractError::ArithmeticOverflow)?;
    let mask_height = i64::try_from(mask.height).map_err(|_| ContractError::ArithmeticOverflow)?;
    let glyph_left = (i64::from(tile.width) - mask_width) / 2 + i64::from(mask.xmin);
    let baseline = i64::midpoint(i64::from(tile.height), mask_height) + i64::from(mask.ymin);
    let glyph_x = i64::from(x) - glyph_left;
    let glyph_y = i64::from(y) - (baseline - i64::from(mask.ymin) - mask_height);
    if glyph_x < 0 || glyph_y < 0 || glyph_x >= mask_width || glyph_y >= mask_height {
        return Ok(0);
    }
    let row = usize::try_from(glyph_y).map_err(|_| ContractError::ArithmeticOverflow)?;
    let column = usize::try_from(glyph_x).map_err(|_| ContractError::ArithmeticOverflow)?;
    let index = row
        .checked_mul(mask.width)
        .and_then(|offset| offset.checked_add(column))
        .ok_or(ContractError::ArithmeticOverflow)?;
    mask.bitmap
        .get(index)
        .copied()
        .ok_or(ContractError::InvalidDimensions)
}

#[cfg(test)]
mod crop_table_tests;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{decode, DecodeLimits, Sampler};
    use image::{DynamicImage, ImageBuffer, ImageFormat, Rgba};
    use image_to_binary_core::{
        Ramp, MAX_CELL_SIZE, MAX_CONTRAST, MAX_FONT_SIZE, MAX_RAMP_LENGTH, MAX_THRESHOLD,
        MIN_CELL_SIZE, MIN_CONTRAST, MIN_FONT_SIZE, MIN_THRESHOLD,
    };
    use std::io::Cursor;
    use std::sync::Arc;

    fn grid_with_height(
        width: u32,
        height: u32,
        dark: bool,
        sampling: Sampling,
        cell_height: u8,
    ) -> Arc<crate::SampleGrid> {
        let image = ImageBuffer::from_fn(width, height, |_x, _y| {
            if dark {
                Rgba([0, 0, 0, 255])
            } else {
                Rgba([255, 255, 255, 255])
            }
        });
        let mut bytes = Cursor::new(Vec::new());
        DynamicImage::ImageRgba8(image)
            .write_to(&mut bytes, ImageFormat::Png)
            .unwrap();
        let source = Arc::new(decode(&bytes.into_inner(), DecodeLimits::default()).unwrap());
        let mut sampler = Sampler::new(source);
        if sampling == Sampling::Average {
            sampler
                .sample_average_rect(5, u32::from(cell_height))
                .unwrap()
        } else {
            sampler.sample(5, sampling).unwrap()
        }
    }

    fn grid(width: u32, height: u32, dark: bool, sampling: Sampling) -> Arc<crate::SampleGrid> {
        grid_with_height(width, height, dark, sampling, 5)
    }

    #[test]
    fn row_budget_enforces_fixed_ceiling_independent_of_configured_limit() {
        let pixels = u32::try_from(MAX_RENDER_ROW_BYTES / 4).unwrap();
        assert_eq!(
            checked_row_budget(pixels, 1, u64::MAX),
            Ok(MAX_RENDER_ROW_BYTES)
        );
        assert_eq!(
            checked_row_budget(pixels + 1, 1, u64::MAX),
            Err(ContractError::ResourceLimitExceeded)
        );
    }

    #[test]
    fn row_budget_enforces_configured_limit_and_overflow() {
        assert_eq!(checked_row_budget(2, 3, 24), Ok(24));
        assert_eq!(
            checked_row_budget(2, 3, 23),
            Err(ContractError::ResourceLimitExceeded)
        );
        assert_eq!(checked_row_budget(0, 3, 1), Ok(0));
        assert_eq!(
            checked_row_budget(u32::MAX, u32::MAX, u64::MAX),
            Err(ContractError::ArithmeticOverflow)
        );
    }

    fn patterned_grid(
        width: u32,
        height: u32,
        sampling: Sampling,
        cell_height: u8,
    ) -> Arc<crate::SampleGrid> {
        let image = ImageBuffer::from_fn(width, height, |x, y| {
            if (x / 5 + y / 5) % 2 == 0 {
                Rgba([0, 0, 0, 255])
            } else {
                Rgba([255, 255, 255, 255])
            }
        });
        let mut bytes = Cursor::new(Vec::new());
        DynamicImage::ImageRgba8(image)
            .write_to(&mut bytes, ImageFormat::Png)
            .unwrap();
        let source = Arc::new(decode(&bytes.into_inner(), DecodeLimits::default()).unwrap());
        let mut sampler = Sampler::new(source);
        if sampling == Sampling::Average {
            sampler
                .sample_average_rect(5, u32::from(cell_height))
                .unwrap()
        } else {
            sampler.sample(5, sampling).unwrap()
        }
    }

    fn inverse_preview_oracle(
        renderer: &mut Renderer,
        grid: &crate::SampleGrid,
        options: RenderOptions,
    ) -> RenderedFrame {
        let full = renderer.render(grid, options).unwrap();
        let export_width = full.width();
        let export_height = full.height();
        let longest = export_width.max(export_height);
        let width = if longest > 1600 {
            u32::try_from(u64::from(export_width) * 1600 / u64::from(longest)).unwrap()
        } else {
            export_width
        };
        let height = if longest > 1600 {
            u32::try_from(u64::from(export_height) * 1600 / u64::from(longest)).unwrap()
        } else {
            export_height
        };
        let mut pixels = Vec::new();
        for y in 0..height {
            for x in 0..width {
                let source_x = u32::try_from(
                    ((u64::from(x) * 2 + 1) * u64::from(export_width)) / (2 * u64::from(width)),
                )
                .unwrap();
                let source_y = u32::try_from(
                    ((u64::from(y) * 2 + 1) * u64::from(export_height)) / (2 * u64::from(height)),
                )
                .unwrap();
                let source_x = source_x.min(export_width - 1);
                let source_y = source_y.min(export_height - 1);
                let index = (usize::try_from(source_y).unwrap()
                    * usize::try_from(export_width).unwrap()
                    + usize::try_from(source_x).unwrap())
                    * 4;
                pixels.extend_from_slice(&full.pixels()[index..index + 4]);
            }
        }
        RenderedFrame {
            width,
            height,
            pixels,
        }
    }

    #[test]
    fn repeated_classic_render_is_byte_stable_and_opaque() {
        let grid = grid(10, 10, true, Sampling::Classic);
        let options = RenderOptions {
            cell_size: 5,
            font_size: 8,
            ..RenderOptions::default()
        };
        let mut renderer = Renderer::new().unwrap();
        let first = renderer.render(&grid, options).unwrap();
        let second = renderer.render(&grid, options).unwrap();
        assert_eq!(
            &first.pixels()[..16],
            &[0, 64, 0, 255, 0, 140, 0, 255, 0, 173, 0, 255, 0, 0, 0, 255]
        );
        assert_eq!(first, second);
        assert!(first.pixels().chunks_exact(4).all(|pixel| pixel[3] == 255));
        assert!(first.pixels().chunks_exact(4).any(|pixel| pixel[1] > 0));
    }

    #[test]
    fn preview_longest_edge_is_bounded_for_narrow_grid() {
        let grid = grid(8_050, 5, false, Sampling::Classic);
        let options = RenderOptions {
            cell_size: 5,
            font_size: 8,
            ..RenderOptions::default()
        };
        let mut renderer = Renderer::new().unwrap();
        let preview = renderer.render_preview(&grid, options).unwrap();
        assert!(preview.width().max(preview.height()) <= 1600);
        let mut task = renderer
            .preview_task(Arc::clone(&grid), options, Generation::new(3))
            .unwrap();
        assert_eq!(
            task.progress().total(),
            u64::from(preview.width()) * u64::from(preview.height())
        );
        while task.progress().completed() < task.progress().total() {
            task.advance(4096, Generation::new(3)).unwrap();
        }
        assert_eq!(task.finish(Generation::new(3)).unwrap(), preview);
    }

    #[test]
    fn incremental_preview_matches_inverse_oracle_for_narrow_downscaled_grid() {
        let grid = patterned_grid(10_005, 25, Sampling::Classic, 5);
        let options = RenderOptions {
            cell_size: 5,
            font_size: 8,
            ..RenderOptions::default()
        };
        let expected = inverse_preview_oracle(&mut Renderer::new().unwrap(), &grid, options);
        assert_eq!((expected.width(), expected.height()), (1600, 3));
        for budget in [1, 17, 4096, u64::MAX] {
            let mut task = Renderer::new()
                .unwrap()
                .preview_task(Arc::clone(&grid), options, Generation::new(9))
                .unwrap();
            while task.progress().completed() < task.progress().total() {
                task.advance(budget, Generation::new(9)).unwrap();
            }
            assert_eq!(task.finish(Generation::new(9)).unwrap(), expected);
        }
    }

    #[test]
    fn rows_concatenate_to_full_frame() {
        let grid = grid(20, 20, true, Sampling::Classic);
        let options = RenderOptions {
            cell_size: 5,
            font_size: 30,
            ..RenderOptions::default()
        };
        let mut renderer = Renderer::new().unwrap();
        let full = renderer.render(&grid, options).unwrap();
        let mut rows = Vec::new();
        rows.extend(renderer.render_rows(&grid, options, 0, 2).unwrap());
        rows.extend(renderer.render_rows(&grid, options, 2, 2).unwrap());
        assert_eq!(full.pixels(), rows.as_slice());
    }

    #[test]
    fn cache_capacity_is_respected_and_options_are_checked() {
        let grid = grid(10, 10, true, Sampling::Classic);
        let options = RenderOptions {
            cell_size: 5,
            font_size: 8,
            ..RenderOptions::default()
        };
        let mut renderer = Renderer::with_cache_capacity(1).unwrap();
        renderer.render(&grid, options).unwrap();
        assert!(renderer.cache_stats().bytes() <= renderer.cache_stats().capacity());
        assert!(renderer
            .render(
                &grid,
                RenderOptions {
                    font_size: 7,
                    ..options
                }
            )
            .is_err());
        assert!(renderer
            .render(
                &grid,
                RenderOptions {
                    max_output_bytes: 1,
                    ..options
                }
            )
            .is_err());
    }

    #[test]
    fn average_geometry_is_rectangular_and_measured() {
        let renderer = Renderer::new().unwrap();
        let geometry = renderer.aspect_geometry(5, 20).unwrap();
        assert!(geometry.source_cell_height > 0);
        assert!(geometry.output_cell_height > geometry.output_cell_width);
        let grid = grid_with_height(
            20,
            20,
            true,
            Sampling::Average,
            u8::try_from(geometry.source_cell_height).unwrap(),
        );
        let mut renderer = Renderer::new().unwrap();
        let frame = renderer
            .render(
                &grid,
                RenderOptions {
                    cell_size: 5,
                    sampling: Sampling::Average,
                    ..RenderOptions::default()
                },
            )
            .unwrap();
        assert_eq!(
            frame.width(),
            grid.width() * u32::from(geometry.output_cell_width)
        );
    }

    #[test]
    fn incremental_preview_matches_inverse_oracle_for_both_sampling_modes() {
        let mut cases = vec![(Sampling::Classic, 8, 5)];
        let geometry_renderer = Renderer::new().unwrap();
        let average_height = u8::try_from(
            geometry_renderer
                .aspect_geometry(5, 30)
                .unwrap()
                .source_cell_height,
        )
        .unwrap();
        cases.push((Sampling::Average, 30, average_height));
        for (sampling, font_size, cell_height) in cases {
            let grid = patterned_grid(85, 61, sampling, cell_height);
            let options = RenderOptions {
                cell_size: 5,
                font_size,
                sampling,
                ..RenderOptions::default()
            };
            let expected = inverse_preview_oracle(&mut Renderer::new().unwrap(), &grid, options);
            assert!(expected.pixels().chunks_exact(4).any(|pixel| pixel[1] > 0));
            assert!(expected.pixels().chunks_exact(4).any(|pixel| pixel[1] == 0));
            for budget in [1, 17, 4096, u64::MAX] {
                let mut renderer = Renderer::with_cache_capacity(1).unwrap();
                let task = renderer
                    .preview_task(Arc::clone(&grid), options, Generation::new(42))
                    .unwrap();
                assert!(renderer.cache_stats().bytes() <= renderer.cache_stats().capacity());
                drop(renderer);
                let mut task = task;
                while task.progress().completed() < task.progress().total() {
                    let before = task.progress().completed();
                    let advance = task.advance(budget, Generation::new(42)).unwrap();
                    let completed = task.progress().completed();
                    assert!(completed - before <= budget);
                    assert!(completed > before);
                    if completed == task.progress().total() {
                        assert_eq!(advance, PreviewAdvance::Completed(task.progress()));
                    }
                }
                assert_eq!(task.finish(Generation::new(42)).unwrap(), expected);
            }
            assert_eq!(
                Renderer::new()
                    .unwrap()
                    .render_preview(&grid, options)
                    .unwrap(),
                expected
            );
        }
    }

    #[test]
    fn preview_task_zero_budget_cancel_stale_and_finish_contracts() {
        let patterned = patterned_grid(50, 50, Sampling::Classic, 5);
        let options = RenderOptions {
            cell_size: 5,
            font_size: 30,
            ..RenderOptions::default()
        };
        let generation = Generation::new(7);
        let tiny_grid = grid(5, 5, true, Sampling::Classic);
        let tiny = Renderer::new()
            .unwrap()
            .preview_task(
                Arc::clone(&tiny_grid),
                RenderOptions {
                    max_output_bytes: 100,
                    ..options
                },
                generation,
            )
            .unwrap();
        assert_eq!((tiny.raster.width, tiny.raster.height), (5, 5));
        assert!(Renderer::new()
            .unwrap()
            .preview_task(
                tiny_grid,
                RenderOptions {
                    max_output_bytes: 4,
                    ..options
                },
                generation,
            )
            .is_err());
        let mut task = Renderer::new()
            .unwrap()
            .preview_task(Arc::clone(&patterned), options, generation)
            .unwrap();
        assert_eq!(
            task.advance(0, generation),
            Err(ContractError::InvalidProgress)
        );
        assert_eq!(task.progress().completed(), 0);
        assert!(matches!(
            task.advance(1, generation),
            Ok(PreviewAdvance::InProgress(progress)) if progress.completed() == 1
        ));
        assert_eq!(task.finish(generation), Err(ContractError::InvalidProgress));

        let mut cancelled_before = Renderer::new()
            .unwrap()
            .preview_task(Arc::clone(&patterned), options, generation)
            .unwrap();
        cancelled_before.cancel();
        assert_eq!(
            cancelled_before.advance(1, generation),
            Err(ContractError::Cancelled)
        );
        assert_eq!(cancelled_before.raster.pixels.capacity(), 0);

        let mut cancelled_partial = Renderer::new()
            .unwrap()
            .preview_task(Arc::clone(&patterned), options, generation)
            .unwrap();
        cancelled_partial.advance(13, generation).unwrap();
        cancelled_partial.cancel();
        assert_eq!(
            cancelled_partial.advance(1, generation),
            Err(ContractError::Cancelled)
        );
        assert_eq!(cancelled_partial.raster.pixels.capacity(), 0);

        let mut stale = Renderer::new()
            .unwrap()
            .preview_task(Arc::clone(&patterned), options, generation)
            .unwrap();
        stale.advance(13, generation).unwrap();
        assert_eq!(
            stale.advance(1, Generation::new(8)),
            Err(ContractError::StaleGeneration)
        );
        assert_eq!(stale.raster.pixels.capacity(), 0);
        assert_eq!(
            stale.advance(1, generation),
            Err(ContractError::StaleGeneration)
        );

        let mut complete = Renderer::new()
            .unwrap()
            .preview_task(patterned, options, generation)
            .unwrap();
        complete.advance(u64::MAX, generation).unwrap();
        complete.cancel();
        assert_eq!(complete.finish(generation), Err(ContractError::Cancelled));
    }

    fn ramp_of(length: usize) -> Ramp {
        let text: String = (0..length)
            .map(|index| char::from(b'!' + u8::try_from(index).unwrap()))
            .collect();
        Ramp::new(&text).unwrap()
    }

    fn mode_options(mode: RenderMode, threshold: u8) -> RenderOptions {
        RenderOptions {
            sampling: Sampling::Average,
            mode,
            threshold,
            ..RenderOptions::default()
        }
    }

    fn glyph_at(luma: u8, options: &RenderOptions) -> char {
        cell_glyph(SampleCell::new(luma, [0; 4]), options)
    }

    #[test]
    fn ascii_endpoints_select_first_and_last_entries() {
        for length in [1, 2, 10, 64] {
            let ramp = ramp_of(length);
            let options = mode_options(RenderMode::Ascii(ramp), 128);
            let bytes = ramp.as_bytes();
            assert_eq!(
                glyph_at(0, &options),
                char::from(bytes[0]),
                "length {length}"
            );
            assert_eq!(
                glyph_at(255, &options),
                char::from(bytes[length - 1]),
                "length {length}"
            );
        }
    }

    #[test]
    fn ascii_index_is_monotone_over_every_luma_value() {
        for length in [1, 2, 3, 10, 64] {
            let ramp = ramp_of(length);
            let options = mode_options(RenderMode::Ascii(ramp), 128);
            let mut previous = 0;
            for luma in 0..=255 {
                let glyph = glyph_at(luma, &options);
                let index = ramp
                    .as_bytes()
                    .iter()
                    .position(|byte| char::from(*byte) == glyph)
                    .unwrap();
                assert!(index >= previous, "length {length} luma {luma}");
                previous = index;
            }
            assert_eq!(previous, length - 1);
        }
    }

    #[test]
    fn ascii_rounds_to_nearest_level_at_midpoints() {
        let ramp = Ramp::new("abc").unwrap();
        let options = mode_options(RenderMode::Ascii(ramp), 128);
        assert_eq!(glyph_at(63, &options), 'a');
        assert_eq!(glyph_at(64, &options), 'b');
        assert_eq!(glyph_at(191, &options), 'b');
        assert_eq!(glyph_at(192, &options), 'c');
        assert_eq!(glyph_at(254, &options), 'c');
    }

    #[test]
    fn binary_follows_threshold_boundary() {
        let options = mode_options(RenderMode::Binary, 128);
        assert_eq!(glyph_at(127, &options), '1');
        assert_eq!(glyph_at(128, &options), '0');
        assert_eq!(glyph_at(0, &options), '1');
        assert_eq!(glyph_at(255, &options), '0');
    }

    #[test]
    fn block_level_boundaries_are_nearest_rounded() {
        let options = mode_options(RenderMode::Block, 128);
        let expected = [
            (0, ' '),
            (31, ' '),
            (32, '\u{2591}'),
            (95, '\u{2591}'),
            (96, '\u{2592}'),
            (159, '\u{2592}'),
            (160, '\u{2593}'),
            (223, '\u{2593}'),
            (224, '\u{2588}'),
            (255, '\u{2588}'),
        ];
        for (luma, glyph) in expected {
            assert_eq!(glyph_at(luma, &options), glyph, "luma {luma}");
        }
    }

    #[test]
    fn block_coverage_matches_its_five_levels() {
        let coverage: Vec<u8> = BLOCK_LEVELS
            .iter()
            .map(|(glyph, _)| block_coverage(*glyph))
            .collect();
        assert_eq!(coverage, [0, 25, 50, 75, 100]);
        assert_eq!(block_coverage('x'), 0);
    }

    const GREEN: Rgb = Rgb {
        red: 0,
        green: 255,
        blue: 0,
    };
    const BLACK: Rgb = Rgb {
        red: 0,
        green: 0,
        blue: 0,
    };

    #[test]
    fn glyph_alpha_blend_is_exact_identity_on_green_over_black() {
        for alpha in 0..=255_u32 {
            let expected = u8::try_from(alpha).unwrap();
            assert_eq!(
                blend(GREEN, BLACK, alpha, 255).unwrap(),
                [0, expected, 0, 255]
            );
        }
    }

    #[test]
    fn block_blend_mixes_foreground_and_background_by_percent() {
        assert_eq!(blend(GREEN, BLACK, 0, 100).unwrap(), [0, 0, 0, 255]);
        assert_eq!(blend(GREEN, BLACK, 25, 100).unwrap(), [0, 64, 0, 255]);
        assert_eq!(blend(GREEN, BLACK, 50, 100).unwrap(), [0, 128, 0, 255]);
        assert_eq!(blend(GREEN, BLACK, 75, 100).unwrap(), [0, 191, 0, 255]);
        assert_eq!(blend(GREEN, BLACK, 100, 100).unwrap(), [0, 255, 0, 255]);
        assert_eq!(
            blend(GREEN, BLACK, 101, 100),
            Err(ContractError::ArithmeticOverflow)
        );
    }

    #[test]
    fn ascii_and_block_reject_non_average_sampling() {
        for mode in [RenderMode::Block, RenderMode::Ascii(Ramp::DEFAULT_ASCII)] {
            let options = RenderOptions {
                sampling: Sampling::Classic,
                mode,
                ..RenderOptions::default()
            };
            assert_eq!(
                options.validate().unwrap_err().to_string(),
                "invalid settings: render mode sampling"
            );
        }
        assert!(RenderOptions::default().validate().is_ok());
        assert!(RenderOptions {
            sampling: Sampling::Average,
            mode: RenderMode::Binary,
            ..RenderOptions::default()
        }
        .validate()
        .is_ok());
    }

    fn styled(style: RenderStyle, mode: RenderMode, threshold: u8) -> RenderOptions {
        RenderOptions {
            style,
            cell_size: 5,
            ..mode_options(mode, threshold)
        }
    }

    fn classic_cell_grid(color: [u8; 4]) -> Arc<crate::SampleGrid> {
        let source = source_pixels(5, 5, move |_, _| color);
        Sampler::new(source).sample(5, Sampling::Classic).unwrap()
    }

    fn source_pixels(
        width: u32,
        height: u32,
        pixel: impl Fn(u32, u32) -> [u8; 4],
    ) -> Arc<crate::DecodedSource> {
        let image = ImageBuffer::from_fn(width, height, |x, y| Rgba(pixel(x, y)));
        let mut bytes = Cursor::new(Vec::new());
        DynamicImage::ImageRgba8(image)
            .write_to(&mut bytes, ImageFormat::Png)
            .unwrap();
        Arc::new(decode(&bytes.into_inner(), DecodeLimits::default()).unwrap())
    }

    #[test]
    fn option_bounds_accept_boundaries_and_reject_just_outside() {
        let base = RenderOptions::default();
        for cell_size in [MIN_CELL_SIZE, MAX_CELL_SIZE] {
            assert!(RenderOptions { cell_size, ..base }.validate().is_ok());
        }
        for cell_size in [MIN_CELL_SIZE - 1, MAX_CELL_SIZE + 1] {
            assert_eq!(
                RenderOptions { cell_size, ..base }
                    .validate()
                    .unwrap_err()
                    .to_string(),
                "invalid settings: cell_size"
            );
        }
        for font_size in [MIN_FONT_SIZE, MAX_FONT_SIZE] {
            assert!(RenderOptions { font_size, ..base }.validate().is_ok());
        }
        for font_size in [MIN_FONT_SIZE - 1, MAX_FONT_SIZE + 1] {
            assert_eq!(
                RenderOptions { font_size, ..base }
                    .validate()
                    .unwrap_err()
                    .to_string(),
                "invalid settings: font_size"
            );
        }
        for contrast in [MIN_CONTRAST, MAX_CONTRAST] {
            let style = RenderStyle {
                contrast,
                ..RenderStyle::default()
            };
            assert!(RenderOptions { style, ..base }.validate().is_ok());
        }
        for contrast in [MIN_CONTRAST - 1, MAX_CONTRAST + 1] {
            let style = RenderStyle {
                contrast,
                ..RenderStyle::default()
            };
            assert_eq!(
                RenderOptions { style, ..base }
                    .validate()
                    .unwrap_err()
                    .to_string(),
                "invalid settings: contrast"
            );
        }
        for threshold in [MIN_THRESHOLD, MAX_THRESHOLD] {
            assert!(RenderOptions { threshold, ..base }.validate().is_ok());
        }
    }

    #[test]
    fn ramp_bound_accepts_sixty_four_entries_and_rejects_sixty_five() {
        let full = Ramp::new(&"a".repeat(MAX_RAMP_LENGTH)).unwrap();
        assert!(RenderOptions {
            sampling: Sampling::Average,
            mode: RenderMode::Ascii(full),
            ..RenderOptions::default()
        }
        .validate()
        .is_ok());
        assert_eq!(
            Ramp::new(&"a".repeat(MAX_RAMP_LENGTH + 1)),
            Err(ContractError::InvalidRamp)
        );
    }

    #[test]
    fn binary_threshold_boundary_flips_at_the_toned_value() {
        let options = mode_options(RenderMode::Binary, 128);
        assert_eq!(glyph_at(127, &options), '1');
        assert_eq!(glyph_at(128, &options), '0');
        let inverted = styled(
            RenderStyle {
                invert: true,
                ..RenderStyle::default()
            },
            RenderMode::Binary,
            128,
        );
        assert_eq!(glyph_at(128, &inverted), '1');
        assert_eq!(glyph_at(127, &inverted), '0');
        assert_eq!(glyph_at(255, &inverted), '1');
        assert_eq!(glyph_at(0, &inverted), '0');
    }

    #[test]
    fn contrast_is_applied_before_the_binary_threshold() {
        let flattened = styled(
            RenderStyle {
                contrast: -100,
                ..RenderStyle::default()
            },
            RenderMode::Binary,
            128,
        );
        for luma in [0, 127, 128, 255] {
            assert_eq!(glyph_at(luma, &flattened), '0', "luma {luma}");
        }
        let flattened_high = styled(
            RenderStyle {
                contrast: -100,
                ..RenderStyle::default()
            },
            RenderMode::Binary,
            129,
        );
        for luma in [0, 255] {
            assert_eq!(glyph_at(luma, &flattened_high), '1', "luma {luma}");
        }
    }

    #[test]
    fn invert_reverses_ramp_index_direction() {
        let ramp = Ramp::new("abc").unwrap();
        let normal = mode_options(RenderMode::Ascii(ramp), 128);
        let inverted = styled(
            RenderStyle {
                invert: true,
                ..RenderStyle::default()
            },
            RenderMode::Ascii(ramp),
            128,
        );
        assert_eq!(glyph_at(0, &normal), 'a');
        assert_eq!(glyph_at(255, &normal), 'c');
        assert_eq!(glyph_at(0, &inverted), 'c');
        assert_eq!(glyph_at(255, &inverted), 'a');
    }

    #[test]
    fn block_levels_follow_the_toned_value_under_invert() {
        let inverted = styled(
            RenderStyle {
                invert: true,
                ..RenderStyle::default()
            },
            RenderMode::Block,
            128,
        );
        assert_eq!(glyph_at(0, &inverted), '\u{2588}');
        assert_eq!(glyph_at(255, &inverted), ' ');
    }

    #[test]
    fn source_color_opaque_cell_renders_its_exact_rgb_at_full_block() {
        let grid = average_single_cell_grid([255, 230, 255, 255]);
        let options = styled(
            RenderStyle {
                color: ColorMode::Source,
                ..RenderStyle::default()
            },
            RenderMode::Block,
            128,
        );
        let frame = Renderer::new().unwrap().render(&grid, options).unwrap();
        assert!(frame
            .pixels()
            .chunks_exact(4)
            .all(|pixel| pixel == [255, 230, 255, 255]));
    }

    #[test]
    fn source_color_transparent_cell_renders_exact_background() {
        let grid = average_single_cell_grid([255, 230, 255, 0]);
        let background = Rgb {
            red: 10,
            green: 20,
            blue: 30,
        };
        let options = styled(
            RenderStyle {
                color: ColorMode::Source,
                background,
                ..RenderStyle::default()
            },
            RenderMode::Block,
            128,
        );
        let frame = Renderer::new().unwrap().render(&grid, options).unwrap();
        assert!(frame
            .pixels()
            .chunks_exact(4)
            .all(|pixel| pixel == [10, 20, 30, 255]));
    }

    #[test]
    fn source_color_half_alpha_matches_the_matte_formula_over_background() {
        let grid = average_single_cell_grid([255, 230, 255, 128]);
        let background = Rgb {
            red: 10,
            green: 20,
            blue: 30,
        };
        let options = styled(
            RenderStyle {
                color: ColorMode::Source,
                background,
                ..RenderStyle::default()
            },
            RenderMode::Block,
            128,
        );
        let frame = Renderer::new().unwrap().render(&grid, options).unwrap();
        let expected = [133, 125, 143, 255];
        assert!(frame
            .pixels()
            .chunks_exact(4)
            .all(|pixel| pixel == expected));
    }

    fn average_single_cell_grid(color: [u8; 4]) -> Arc<crate::SampleGrid> {
        let cell_height = u32::from(
            Renderer::new()
                .unwrap()
                .aspect_geometry(5, 30)
                .unwrap()
                .source_cell_height,
        );
        let source = source_pixels(5, cell_height, move |_, _| color);
        Sampler::new(source)
            .sample_average_rect(5, cell_height)
            .unwrap()
    }

    #[test]
    fn source_color_is_opaque_and_background_bounded_for_every_mode() {
        let background = Rgb {
            red: 10,
            green: 20,
            blue: 30,
        };
        let style = RenderStyle {
            color: ColorMode::Source,
            background,
            ..RenderStyle::default()
        };
        let color = [255, 230, 255, 128];
        let average = average_single_cell_grid(color);
        let classic = classic_cell_grid(color);
        for (mode, grid, sampling) in [
            (RenderMode::Binary, classic, Sampling::Classic),
            (
                RenderMode::Ascii(Ramp::DEFAULT_ASCII),
                Arc::clone(&average),
                Sampling::Average,
            ),
            (RenderMode::Block, average, Sampling::Average),
        ] {
            let options = RenderOptions {
                sampling,
                style,
                cell_size: 5,
                ..mode_options(mode, 128)
            };
            let frame = Renderer::new().unwrap().render(&grid, options).unwrap();
            for pixel in frame.pixels().chunks_exact(4) {
                assert_eq!(pixel[3], 255, "{mode:?}");
                for (value, (low, high)) in pixel[..3].iter().zip([(10, 255), (20, 230), (30, 255)])
                {
                    assert!((low..=high).contains(value), "{mode:?} {pixel:?}");
                }
            }
        }
    }

    #[test]
    fn monochrome_block_extremes_are_exact_foreground_and_background() {
        let style = RenderStyle {
            foreground: Rgb {
                red: 255,
                green: 128,
                blue: 0,
            },
            background: Rgb {
                red: 0,
                green: 0,
                blue: 64,
            },
            ..RenderStyle::default()
        };
        let dark = average_single_cell_grid([0, 0, 0, 255]);
        let light = average_single_cell_grid([255, 255, 255, 255]);
        let options = styled(style, RenderMode::Block, 128);
        let mut renderer = Renderer::new().unwrap();
        let background = renderer.render(&dark, options).unwrap();
        assert!(background
            .pixels()
            .chunks_exact(4)
            .all(|pixel| pixel == [0, 0, 64, 255]));
        let foreground = renderer.render(&light, options).unwrap();
        assert!(foreground
            .pixels()
            .chunks_exact(4)
            .all(|pixel| pixel == [255, 128, 0, 255]));
    }

    #[test]
    fn monochrome_ignores_sampled_color_for_every_mode() {
        let grid = average_single_cell_grid([255, 230, 255, 255]);
        let style = RenderStyle {
            foreground: Rgb {
                red: 1,
                green: 2,
                blue: 3,
            },
            ..RenderStyle::default()
        };
        let mut renderer = Renderer::new().unwrap();
        let block = renderer
            .render(&grid, styled(style, RenderMode::Block, 128))
            .unwrap();
        assert!(block
            .pixels()
            .chunks_exact(4)
            .all(|pixel| pixel == [1, 2, 3, 255]));
    }

    fn text_options(sampling: Sampling, mode: RenderMode) -> RenderOptions {
        RenderOptions {
            cell_size: 5,
            font_size: 30,
            sampling,
            mode,
            ..RenderOptions::default()
        }
    }

    fn text_grid(
        columns: u32,
        rows: u32,
        sampling: Sampling,
        luma: impl Fn(u32, u32) -> u8 + Send + Sync + 'static,
    ) -> Arc<crate::SampleGrid> {
        let cell_height = match sampling {
            Sampling::Classic => 5,
            Sampling::Average => u32::from(
                Renderer::new()
                    .unwrap()
                    .aspect_geometry(5, 30)
                    .unwrap()
                    .source_cell_height,
            ),
        };
        let source = source_pixels(columns * 5, rows * cell_height, move |x, y| {
            let value = luma(x / 5, y / cell_height);
            [value, value, value, 255]
        });
        let mut sampler = Sampler::new(source);
        match sampling {
            Sampling::Classic => sampler.sample(5, Sampling::Classic).unwrap(),
            Sampling::Average => sampler.sample_average_rect(5, cell_height).unwrap(),
        }
    }

    fn text_of(grid: &crate::SampleGrid, options: RenderOptions) -> Vec<u8> {
        Renderer::new()
            .unwrap()
            .text_rows(grid, options, 0, grid.height())
            .unwrap()
    }

    fn black_white_cells(pattern: &[&[u8]]) -> Arc<crate::SampleGrid> {
        let rows = u32::try_from(pattern.len()).unwrap();
        let columns = u32::try_from(pattern[0].len()).unwrap();
        let cells: Vec<Vec<u8>> = pattern.iter().map(|row| row.to_vec()).collect();
        let sampling = Sampling::Average;
        text_grid(columns, rows, sampling, move |x, y| {
            if cells[usize::try_from(y).unwrap()][usize::try_from(x).unwrap()] == b'w' {
                255
            } else {
                0
            }
        })
    }

    #[test]
    fn binary_text_matches_exact_bytes() {
        let grid = black_white_cells(&[b"kwk", b"wkw"]);
        let options = text_options(Sampling::Average, RenderMode::Binary);
        assert_eq!(text_of(&grid, options), b"101\n010\n");
    }

    #[test]
    fn ascii_default_ramp_text_matches_exact_bytes() {
        let grid = black_white_cells(&[b"kwk", b"wkw"]);
        let options = text_options(Sampling::Average, RenderMode::Ascii(Ramp::DEFAULT_ASCII));
        assert_eq!(text_of(&grid, options), " @ \n@ @\n".as_bytes());
    }

    #[test]
    fn ascii_custom_ramp_with_space_matches_exact_bytes() {
        let grid = black_white_cells(&[b"kwk", b"wkw"]);
        let ramp = Ramp::new(" .#").unwrap();
        let options = text_options(Sampling::Average, RenderMode::Ascii(ramp));
        assert_eq!(text_of(&grid, options), b" # \n# #\n");
    }

    #[test]
    fn block_text_matches_exact_multibyte_bytes() {
        let grid = black_white_cells(&[b"kwk", b"wkw"]);
        let options = text_options(Sampling::Average, RenderMode::Block);
        assert_eq!(
            text_of(&grid, options),
            " \u{2588} \n\u{2588} \u{2588}\n".as_bytes()
        );

        let levels = text_grid(5, 1, Sampling::Average, |x, _| {
            [0, 64, 128, 191, 255][x as usize]
        });
        assert_eq!(
            text_of(&levels, options),
            " \u{2591}\u{2592}\u{2593}\u{2588}\n".as_bytes()
        );
    }

    #[test]
    fn trailing_and_all_space_lines_are_preserved() {
        let grid = black_white_cells(&[b"kkk", b"wkk"]);
        let options = text_options(Sampling::Average, RenderMode::Ascii(Ramp::DEFAULT_ASCII));
        assert_eq!(text_of(&grid, options), b"   \n@  \n");
    }

    #[test]
    fn text_is_valid_utf8_with_lf_only_and_grid_shape() {
        let grid = text_grid(7, 5, Sampling::Average, |x, y| {
            u8::try_from((x * 37 + y * 91) % 256).unwrap()
        });
        for mode in [
            RenderMode::Binary,
            RenderMode::Ascii(Ramp::DEFAULT_ASCII),
            RenderMode::Block,
        ] {
            let bytes = text_of(&grid, text_options(Sampling::Average, mode));
            assert!(!bytes.contains(&b'\r'));
            assert!(!bytes.starts_with(&[0xEF, 0xBB, 0xBF]));
            assert_eq!(bytes.last(), Some(&b'\n'));
            let text = String::from_utf8(bytes).unwrap();
            let lines: Vec<&str> = text.split('\n').collect();
            assert_eq!(lines.len(), 6);
            assert_eq!(lines[5], "");
            for line in &lines[..5] {
                assert_eq!(line.chars().count(), 7);
            }
        }
    }

    #[test]
    fn every_character_is_the_cell_glyph_and_dimensions_agree() {
        let grid = text_grid(4, 3, Sampling::Average, |x, y| {
            u8::try_from((x * 70 + y * 20) % 256).unwrap()
        });
        let options = text_options(Sampling::Average, RenderMode::Block);
        let renderer = Renderer::new().unwrap();
        let text = String::from_utf8(text_of(&grid, options)).unwrap();
        let mut characters = text.chars().filter(|character| *character != '\n');
        for y in 0..grid.height() {
            for x in 0..grid.width() {
                let cell = grid.cell(x, y).unwrap();
                assert_eq!(characters.next(), Some(cell_glyph(cell, &options)));
            }
        }
        assert!(characters.next().is_none());
        let geometry = renderer.aspect_geometry(5, 30).unwrap();
        assert_eq!(
            renderer.frame_dimensions(&grid, options).unwrap(),
            (
                grid.width() * u32::from(geometry.output_cell_width),
                grid.height() * u32::from(geometry.output_cell_height),
            )
        );
    }

    #[test]
    fn tone_and_threshold_change_text_while_colour_does_not() {
        let darker = text_grid(2, 1, Sampling::Classic, |x, _| [100, 200][x as usize]);
        let binary = text_options(Sampling::Classic, RenderMode::Binary);
        assert_eq!(text_of(&darker, binary), b"10\n");

        let inverted = RenderOptions {
            style: RenderStyle {
                invert: true,
                ..RenderStyle::default()
            },
            ..binary
        };
        assert_eq!(text_of(&darker, inverted), b"01\n");

        let raised = RenderOptions {
            threshold: 100,
            ..binary
        };
        assert_eq!(text_of(&darker, raised), b"00\n");

        let flattened = RenderOptions {
            style: RenderStyle {
                contrast: -100,
                ..RenderStyle::default()
            },
            ..binary
        };
        assert_eq!(text_of(&darker, flattened), b"00\n");

        let recoloured = RenderOptions {
            style: RenderStyle {
                foreground: Rgb {
                    red: 9,
                    green: 9,
                    blue: 9,
                },
                background: Rgb {
                    red: 200,
                    green: 0,
                    blue: 0,
                },
                color: ColorMode::Source,
                ..RenderStyle::default()
            },
            ..binary
        };
        assert_eq!(text_of(&darker, recoloured), b"10\n");
    }

    #[test]
    fn text_batches_concatenate_to_the_full_text() {
        let grid = text_grid(6, 7, Sampling::Average, |x, y| {
            u8::try_from((x * 41 + y * 13) % 256).unwrap()
        });
        let options = text_options(Sampling::Average, RenderMode::Ascii(Ramp::DEFAULT_ASCII));
        let renderer = Renderer::new().unwrap();
        let full = renderer.text_rows(&grid, options, 0, 7).unwrap();
        assert_eq!(full, text_of(&grid, options));
        for batch in [1, 2, 3, 6] {
            let mut joined = Vec::new();
            let mut start = 0;
            while start < 7 {
                let count = batch.min(7 - start);
                joined.extend(renderer.text_rows(&grid, options, start, count).unwrap());
                start += count;
            }
            assert_eq!(joined, full, "batch {batch}");
        }
    }

    #[test]
    fn text_lines_match_the_png_grid_dimensions() {
        for (columns, rows, sampling, mode) in [
            (37, 23, Sampling::Classic, RenderMode::Binary),
            (6, 7, Sampling::Average, RenderMode::Block),
            (
                9,
                4,
                Sampling::Average,
                RenderMode::Ascii(Ramp::DEFAULT_ASCII),
            ),
        ] {
            let grid = text_grid(columns, rows, sampling, |x, y| {
                u8::try_from((x * 41 + y * 13) % 256).unwrap()
            });
            let options = text_options(sampling, mode);
            let renderer = Renderer::new().unwrap();
            let (frame_width, frame_height) = renderer.frame_dimensions(&grid, options).unwrap();
            let text = String::from_utf8(text_of(&grid, options)).unwrap();
            let lines: Vec<&str> = text.split_inclusive('\n').collect();
            assert_eq!(lines.len(), usize::try_from(grid.height()).unwrap());
            for line in &lines {
                assert_eq!(
                    line.trim_end_matches('\n').chars().count(),
                    usize::try_from(grid.width()).unwrap()
                );
            }
            assert!(frame_width > 0 && frame_width % grid.width() == 0);
            if sampling == Sampling::Classic {
                assert_eq!(frame_width, grid.width() * u32::from(options.cell_size));
                assert_eq!(frame_height, grid.height() * u32::from(options.cell_size));
            }
        }
    }

    #[test]
    fn text_rows_reject_the_same_ranges_as_render_rows() {
        let grid = text_grid(3, 4, Sampling::Average, |_, _| 128);
        let options = text_options(Sampling::Average, RenderMode::Block);
        let mut renderer = Renderer::new().unwrap();
        for (start, count) in [(0, 0), (4, 1), (2, 3), (u32::MAX, 2)] {
            let text = renderer
                .text_rows(&grid, options, start, count)
                .unwrap_err();
            let rows = renderer
                .render_rows(&grid, options, start, count)
                .unwrap_err();
            assert_eq!(format!("{text:?}"), format!("{rows:?}"), "{start}+{count}");
        }
        assert!(matches!(
            renderer.text_rows(&grid, options, 0, 0),
            Err(RenderError::Contract(ContractError::InvalidDimensions))
        ));
        assert!(matches!(
            renderer.text_rows(&grid, options, u32::MAX, 2),
            Err(RenderError::Contract(ContractError::ArithmeticOverflow))
        ));
    }

    #[test]
    fn text_batch_respects_the_output_ceiling() {
        let grid = text_grid(3, 2, Sampling::Classic, |_, _| 0);
        let tight = RenderOptions {
            max_output_bytes: 19,
            ..text_options(Sampling::Classic, RenderMode::Binary)
        };
        let renderer = Renderer::new().unwrap();
        assert!(matches!(
            renderer.text_rows(&grid, tight, 0, 2),
            Err(RenderError::Contract(ContractError::ResourceLimitExceeded))
        ));
        let exact = RenderOptions {
            max_output_bytes: 20,
            ..tight
        };
        assert_eq!(
            renderer.text_rows(&grid, exact, 0, 2).unwrap(),
            b"111\n111\n"
        );
    }

    #[test]
    fn glyph_byte_bound_covers_every_mode() {
        let printable: String = (0x20_u8..0x20 + 64).map(char::from).collect();
        let ramp = Ramp::new(&printable).unwrap();
        for luma in 0..=255_u8 {
            for mode in [
                RenderMode::Binary,
                RenderMode::Ascii(ramp),
                RenderMode::Block,
                RenderMode::Contour,
            ] {
                let options = RenderOptions {
                    mode,
                    ..RenderOptions::default()
                };
                let glyph = glyph_at(luma, &options);
                assert!(glyph.len_utf8() <= MAX_TEXT_GLYPH_BYTES, "luma {luma}");
            }
        }
    }

    fn contour_options() -> RenderOptions {
        RenderOptions {
            cell_size: 5,
            font_size: 30,
            sampling: Sampling::Average,
            mode: RenderMode::Contour,
            ..RenderOptions::default()
        }
    }

    fn luma_grid(width: u32, height: u32, luma: impl Fn(u32, u32) -> u8) -> crate::SampleGrid {
        let mut cells = Vec::new();
        for y in 0..height {
            for x in 0..width {
                cells.push(SampleCell::new(luma(x, y), [0; 4]));
            }
        }
        crate::SampleGrid::from_cells(width, height, cells)
    }

    fn glyph_rows(grid: &crate::SampleGrid, options: &RenderOptions) -> Vec<String> {
        (0..grid.height())
            .map(|y| {
                (0..grid.width())
                    .map(|x| grid_glyph(grid, x, y, options))
                    .collect()
            })
            .collect()
    }

    fn flat_ramp_glyph(luma: u8) -> char {
        glyph_at(
            luma,
            &mode_options(RenderMode::Ascii(Ramp::CONTOUR_FLAT), 128),
        )
    }

    #[test]
    fn contour_draws_bars_along_a_vertical_step() {
        let grid = luma_grid(6, 4, |x, _| if x < 3 { 0 } else { 255 });
        for row in glyph_rows(&grid, &contour_options()) {
            assert_eq!(row, "  ||@@");
        }
    }

    #[test]
    fn contour_draws_dashes_along_a_horizontal_step() {
        let grid = luma_grid(4, 6, |_, y| if y < 3 { 0 } else { 255 });
        assert_eq!(
            glyph_rows(&grid, &contour_options()),
            ["    ", "    ", "----", "----", "@@@@", "@@@@"]
        );
    }

    #[test]
    fn contour_draws_a_slash_when_the_bright_side_is_down_right() {
        let grid = luma_grid(8, 8, |x, y| if x + y >= 8 { 255 } else { 0 });
        let options = contour_options();
        assert_eq!(grid_glyph(&grid, 4, 3, &options), '/');
        assert_eq!(grid_glyph(&grid, 3, 4, &options), '/');
        assert_eq!(grid_glyph(&grid, 5, 3, &options), '/');
    }

    #[test]
    fn contour_draws_a_backslash_when_the_bright_side_is_up_right() {
        let grid = luma_grid(8, 8, |x, y| if x > y { 255 } else { 0 });
        let options = contour_options();
        assert_eq!(grid_glyph(&grid, 3, 3, &options), '\\');
        assert_eq!(grid_glyph(&grid, 4, 4, &options), '\\');
        assert_eq!(grid_glyph(&grid, 5, 5, &options), '\\');
    }

    #[test]
    fn contour_swaps_every_stroke_with_the_bright_side() {
        let options = contour_options();
        let rising = luma_grid(6, 4, |x, _| if x < 3 { 255 } else { 0 });
        let falling = luma_grid(4, 6, |_, y| if y < 3 { 255 } else { 0 });
        assert_eq!(glyph_rows(&rising, &options)[1], "@@||  ");
        assert_eq!(glyph_rows(&falling, &options)[2], "----");
        let slash = luma_grid(8, 8, |x, y| if x + y < 8 { 255 } else { 0 });
        assert_eq!(grid_glyph(&slash, 4, 3, &options), '/');
        let backslash = luma_grid(8, 8, |x, y| if x > y { 0 } else { 255 });
        assert_eq!(grid_glyph(&backslash, 3, 3, &options), '\\');
    }

    #[test]
    fn contour_splits_directions_at_twenty_two_and_a_half_degrees() {
        assert_eq!(edge_stroke(1000, 414), '|');
        assert_eq!(edge_stroke(1000, -414), '|');
        assert_eq!(edge_stroke(1000, 415), '/');
        assert_eq!(edge_stroke(1000, -415), '\\');
        assert_eq!(edge_stroke(-1000, 415), '\\');
        assert_eq!(edge_stroke(-1000, -415), '/');
        assert_eq!(edge_stroke(414, 1000), '-');
        assert_eq!(edge_stroke(-414, 1000), '-');
        assert_eq!(edge_stroke(415, 1000), '/');
        assert_eq!(edge_stroke(-415, 1000), '\\');
        assert_eq!(edge_stroke(1000, 0), '|');
        assert_eq!(edge_stroke(0, 1000), '-');
        assert_eq!(edge_stroke(765, 765), '/');
        assert_eq!(edge_stroke(765, -765), '\\');
    }

    #[test]
    fn contour_falls_back_to_the_flat_ramp_on_flat_areas() {
        let options = contour_options();
        for luma in [0_u8, 1, 64, 127, 128, 200, 255] {
            let grid = luma_grid(5, 4, |_, _| luma);
            for row in glyph_rows(&grid, &options) {
                assert_eq!(row, flat_ramp_glyph(luma).to_string().repeat(5), "{luma}");
            }
        }
        assert_eq!(flat_ramp_glyph(0), ' ');
        assert_eq!(flat_ramp_glyph(255), '@');
    }

    #[test]
    fn contour_edge_level_is_the_first_magnitude_that_draws_a_stroke() {
        let options = contour_options();
        let below = luma_grid(4, 3, |x, _| if x < 2 { 100 } else { 100 + 63 });
        let at = luma_grid(4, 3, |x, _| if x < 2 { 100 } else { 100 + 64 });
        assert_eq!(CONTOUR_EDGE, 64 * 4);
        assert_eq!(grid_glyph(&below, 1, 1, &options), flat_ramp_glyph(100));
        assert_eq!(grid_glyph(&at, 1, 1, &options), '|');
    }

    #[test]
    fn contour_clamps_neighbours_at_the_grid_border() {
        let options = contour_options();
        let one = luma_grid(1, 1, |_, _| 200);
        assert_eq!(grid_glyph(&one, 0, 0, &options), flat_ramp_glyph(200));

        let column = luma_grid(1, 6, |_, y| if y < 3 { 0 } else { 255 });
        assert_eq!(
            glyph_rows(&column, &options),
            [" ", " ", "-", "-", "@", "@"]
        );
        let row = luma_grid(6, 1, |x, _| if x < 3 { 0 } else { 255 });
        assert_eq!(glyph_rows(&row, &options), ["  ||@@"]);

        let corner = luma_grid(3, 3, |x, _| if x == 0 { 0 } else { 255 });
        for y in 0..3 {
            assert_eq!(grid_glyph(&corner, 0, y, &options), '|');
            assert_eq!(grid_glyph(&corner, 1, y, &options), '|');
            assert_eq!(grid_glyph(&corner, 2, y, &options), '@');
        }
        let flat_edge = luma_grid(3, 3, |_, y| if y == 0 { 255 } else { 0 });
        assert_eq!(grid_glyph(&flat_edge, 2, 2, &options), ' ');
        assert_eq!(grid_glyph(&flat_edge, 2, 0, &options), '-');
    }

    #[test]
    fn contour_reads_the_toned_luma_and_invert_keeps_every_direction() {
        let plain = contour_options();
        let mut inverted = plain;
        inverted.style.invert = true;
        let slash = luma_grid(8, 8, |x, y| if x + y >= 8 { 255 } else { 0 });
        let backslash = luma_grid(8, 8, |x, y| if x > y { 255 } else { 0 });
        let vertical = luma_grid(6, 4, |x, _| if x < 3 { 0 } else { 255 });
        let horizontal = luma_grid(4, 6, |_, y| if y < 3 { 0 } else { 255 });
        for (grid, x, y, stroke) in [
            (&slash, 4, 3, '/'),
            (&backslash, 3, 3, '\\'),
            (&vertical, 2, 1, '|'),
            (&horizontal, 1, 2, '-'),
        ] {
            assert_eq!(grid_glyph(grid, x, y, &plain), stroke);
            assert_eq!(grid_glyph(grid, x, y, &inverted), stroke);
        }
        assert_eq!(glyph_rows(&vertical, &inverted)[0], "@@||  ");

        let faint = luma_grid(4, 3, |x, _| if x < 2 { 108 } else { 148 });
        let mut boosted = plain;
        boosted.style.contrast = 100;
        assert_eq!(grid_glyph(&faint, 1, 1, &plain), flat_ramp_glyph(108));
        assert_eq!(grid_glyph(&faint, 1, 1, &boosted), '|');
        let mut flattened = plain;
        flattened.style.contrast = -100;
        assert_eq!(
            grid_glyph(&vertical, 2, 1, &flattened),
            flat_ramp_glyph(128)
        );
    }

    #[test]
    fn grid_glyph_keeps_the_other_modes_cell_local() {
        let grid = luma_grid(7, 5, |x, y| u8::try_from((x * 37 + y * 91) % 256).unwrap());
        for mode in [
            RenderMode::Binary,
            RenderMode::Ascii(Ramp::DEFAULT_ASCII),
            RenderMode::Ascii(Ramp::new("01").unwrap()),
            RenderMode::Block,
        ] {
            let options = mode_options(mode, 128);
            for y in 0..grid.height() {
                for x in 0..grid.width() {
                    let cell = grid.cell(x, y).unwrap();
                    assert_eq!(
                        grid_glyph(&grid, x, y, &options),
                        cell_glyph(cell, &options)
                    );
                }
            }
        }
        assert_eq!(
            grid_glyph(&grid, 7, 0, &contour_options()),
            ' ',
            "outside the grid"
        );
    }

    #[test]
    fn contour_cell_glyph_is_the_flat_ramp_level() {
        for luma in 0..=255_u8 {
            assert_eq!(glyph_at(luma, &contour_options()), flat_ramp_glyph(luma));
        }
    }

    fn contour_test_grid() -> Arc<crate::SampleGrid> {
        text_grid(12, 9, Sampling::Average, |x, y| {
            if x < 4 || (x + y) % 7 == 0 {
                30
            } else if y > 5 {
                200
            } else {
                u8::try_from(x * 20).unwrap()
            }
        })
    }

    #[test]
    fn contour_text_is_the_grid_glyph_of_every_cell() {
        let grid = contour_test_grid();
        let options = contour_options();
        let text = String::from_utf8(text_of(&grid, options)).unwrap();
        let lines: Vec<&str> = text.lines().collect();
        assert_eq!(lines.len(), 9);
        let mut strokes = 0;
        for (y, line) in lines.iter().enumerate() {
            assert_eq!(line.chars().count(), 12);
            for (x, glyph) in line.chars().enumerate() {
                let expected = grid_glyph(
                    &grid,
                    u32::try_from(x).unwrap(),
                    u32::try_from(y).unwrap(),
                    &options,
                );
                assert_eq!(glyph, expected, "({x}, {y})");
                strokes += usize::from("-/|\\".contains(glyph));
            }
        }
        assert!(strokes > 8, "the pattern draws strokes: {strokes}");
        let batched: Vec<u8> = (0..9)
            .flat_map(|row| {
                Renderer::new()
                    .unwrap()
                    .text_rows(&grid, options, row, 1)
                    .unwrap()
            })
            .collect();
        assert_eq!(batched, text.as_bytes());
    }

    #[test]
    fn contour_png_tiles_draw_the_text_glyphs() {
        let grid = contour_test_grid();
        let options = contour_options();
        let mut renderer = Renderer::new().unwrap();
        let frame = renderer.render(&grid, options).unwrap();
        let tile = renderer.tile_geometry(options).unwrap();
        let tile_at = |pixels: &[u8], x: u32, y: u32| -> Vec<u8> {
            let stride = usize::try_from(frame.width()).unwrap() * 4;
            let mut tile_bytes = Vec::new();
            for row in 0..tile.height {
                let start = usize::try_from(y * tile.height + row).unwrap() * stride
                    + usize::try_from(x * tile.width).unwrap() * 4;
                let end = start + usize::try_from(tile.width).unwrap() * 4;
                tile_bytes.extend_from_slice(&pixels[start..end]);
            }
            tile_bytes
        };
        let mut seen = std::collections::BTreeSet::new();
        for y in 0..grid.height() {
            for x in 0..grid.width() {
                let glyph = grid_glyph(&grid, x, y, &options);
                seen.insert(glyph);
                let single = RenderOptions {
                    mode: RenderMode::Ascii(Ramp::new(&glyph.to_string()).unwrap()),
                    ..options
                };
                let oracle = renderer.render(&grid, single).unwrap();
                assert_eq!(
                    tile_at(frame.pixels(), x, y),
                    tile_at(oracle.pixels(), x, y),
                    "({x}, {y}) {glyph:?}"
                );
            }
        }
        for stroke in ['-', '/', '|', '\\'] {
            assert!(seen.contains(&stroke), "stroke {stroke:?} appears");
        }
    }

    #[test]
    fn contour_rows_match_the_full_png() {
        let grid = contour_test_grid();
        let options = contour_options();
        let mut renderer = Renderer::new().unwrap();
        let full = renderer.render(&grid, options).unwrap();
        let mut rows = Vec::new();
        for row in 0..grid.height() {
            rows.extend(renderer.render_rows(&grid, options, row, 1).unwrap());
        }
        assert_eq!(rows, full.pixels());
    }

    #[test]
    fn contour_preview_matches_the_png_for_any_budget() {
        let grid = contour_test_grid();
        let options = contour_options();
        let expected = inverse_preview_oracle(&mut Renderer::new().unwrap(), &grid, options);
        for budget in [1, 997, u64::MAX] {
            let mut task = Renderer::new()
                .unwrap()
                .preview_task(Arc::clone(&grid), options, Generation::new(4))
                .unwrap();
            while task.progress().completed() < task.progress().total() {
                task.advance(budget, Generation::new(4)).unwrap();
            }
            assert_eq!(
                task.finish(Generation::new(4)).unwrap(),
                expected,
                "{budget}"
            );
        }
    }

    #[test]
    fn contour_flat_ramp_gains_ink_with_every_entry_and_never_draws_a_stroke() {
        let mut renderer = Renderer::new().unwrap();
        let ink: Vec<u64> = Ramp::CONTOUR_FLAT
            .as_bytes()
            .iter()
            .map(|byte| {
                let mask = renderer
                    .atlas
                    .get(&renderer.font, char::from(*byte), 40.0)
                    .unwrap();
                mask.bitmap.iter().map(|value| u64::from(*value)).sum()
            })
            .collect();
        assert_eq!(ink[0], 0);
        assert!(ink.windows(2).all(|pair| pair[0] < pair[1]), "{ink:?}");
        for luma in 0..=255_u8 {
            assert!(!"-/|\\_".contains(flat_ramp_glyph(luma)), "{luma}");
        }
    }

    #[test]
    fn preview_matches_the_png_oracle_in_every_mode_and_budget() {
        let cell_height = Renderer::new()
            .unwrap()
            .aspect_geometry(5, 14)
            .unwrap()
            .source_cell_height;
        let grid = patterned_grid(
            60,
            40,
            Sampling::Average,
            u8::try_from(cell_height).unwrap(),
        );
        for mode in [
            RenderMode::Binary,
            RenderMode::Ascii(Ramp::DEFAULT_ASCII),
            RenderMode::Block,
            RenderMode::Contour,
        ] {
            let options = RenderOptions {
                cell_size: 5,
                font_size: 14,
                sampling: Sampling::Average,
                mode,
                ..RenderOptions::default()
            };
            let expected = inverse_preview_oracle(&mut Renderer::new().unwrap(), &grid, options);
            for budget in [1, 311, u64::MAX] {
                let mut task = Renderer::new()
                    .unwrap()
                    .preview_task(Arc::clone(&grid), options, Generation::new(6))
                    .unwrap();
                while task.progress().completed() < task.progress().total() {
                    task.advance(budget, Generation::new(6)).unwrap();
                }
                assert_eq!(
                    task.finish(Generation::new(6)).unwrap(),
                    expected,
                    "{mode:?} {budget}"
                );
            }
        }
    }

    #[test]
    fn contour_requires_average_sampling_in_every_entry_point() {
        let classic = RenderOptions {
            sampling: Sampling::Classic,
            ..contour_options()
        };
        let grid = text_grid(4, 3, Sampling::Classic, |x, _| {
            u8::try_from(x * 60).unwrap()
        });
        let mut renderer = Renderer::new().unwrap();
        let refused = |error: RenderError| {
            matches!(
                error,
                RenderError::Contract(ContractError::InvalidSettings("render mode sampling"))
            )
        };
        assert!(refused(renderer.render(&grid, classic).unwrap_err()));
        assert!(refused(
            renderer.render_rows(&grid, classic, 0, 1).unwrap_err()
        ));
        assert!(refused(
            renderer.text_rows(&grid, classic, 0, 1).unwrap_err()
        ));
        assert!(refused(
            renderer.frame_dimensions(&grid, classic).unwrap_err()
        ));
    }
}
