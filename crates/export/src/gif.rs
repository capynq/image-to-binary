//! Bounded, frame-by-frame animated GIF encoding over the shared counting sink.
//!
//! Global-palette streams ([`GifColors::Monochrome`], [`GifColors::Palette`]) retain the previous
//! frame's index plane, so later frames store only the bounding box of changed indices.
//! [`GifColors::Source`] frames carry their own palettes and are always written in full.

use std::borrow::Cow;
use std::io::Write;
use std::sync::atomic::Ordering;
use std::sync::Arc;

use gif::{DisposalMethod, Frame, Repeat};
use image_to_binary_core::ContractError;

use crate::counting::{CountedWriter, WriteFlags};
use crate::palette::{GifPalette, PaletteMapper};
use crate::ExportError;

/// Speed passed to `gif::Frame::from_rgba_speed` for source-colour frames. It is fixed so equal
/// frames always quantise to equal bytes; the crate's default of 10 trades palette quality for time.
pub const SOURCE_QUANTIZATION_SPEED: i32 = 10;

/// Ramp entries of the monochrome palette; the 256th index is the reserved transparent index.
const MONOCHROME_ENTRIES: usize = 255;

/// Loop behaviour written as the NETSCAPE2.0 application extension.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum GifRepeat {
    /// Repeats until playback stops.
    Infinite,
    /// Repeats this many times after the first play. `Finite(0)` plays once and writes no extension.
    Finite(u16),
}

/// How much of the canvas each frame after the first stores.
///
/// The choice never changes the decoded, composited pixels of a global-palette stream, only its
/// size. Per-frame palettes ([`GifColors::Source`]) always store full frames.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub enum GifFrames {
    /// Every frame covers the whole canvas.
    Full,
    /// Frame 0 covers the canvas. Each later frame covers the bounding box of indices that differ
    /// from the previous frame, with unchanged pixels inside it set to the reserved transparent
    /// index; a frame with no change is one transparent pixel at the origin.
    #[default]
    Changed,
}

/// How frame pixels become GIF palette indices.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum GifColors {
    /// Every frame indexes one global palette: 255 entries interpolated from `background` to
    /// `foreground`, both exact, plus one reserved transparent index after them. Monochrome
    /// renders are blends of these two colours, so each pixel maps to its nearest ramp entry.
    /// Equal endpoints give a single ramp entry.
    Monochrome {
        /// Colour of coverage zero.
        background: [u8; 3],
        /// Colour of full coverage.
        foreground: [u8; 3],
    },
    /// Every frame indexes one trained global palette of 1 to 255 entries, followed by the
    /// reserved transparent index. Each pixel maps to its nearest entry, so equal pixels always
    /// map to equal indices.
    Palette(GifPalette),
    /// Each frame carries its own palette from `gif::Frame::from_rgba_speed` at
    /// [`SOURCE_QUANTIZATION_SPEED`].
    Source,
}

/// Checked canvas size, loop behaviour and colour policy for one GIF stream.
///
/// Invariant: both dimensions lie in `1..=65535`, the GIF logical screen limit.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct GifExportPlan {
    width: u16,
    height: u16,
    max_encoded_bytes: u64,
    repeat: GifRepeat,
    colors: GifColors,
    frames: GifFrames,
}

impl GifExportPlan {
    /// Creates a plan for a `width` by `height` canvas with a bounded encoded output.
    ///
    /// # Errors
    ///
    /// Returns [`ContractError::InvalidDimensions`] for a zero dimension or one above 65535,
    /// and [`ContractError::InvalidSettings`] for a zero output ceiling.
    pub fn new(
        width: u32,
        height: u32,
        max_encoded_bytes: u64,
        repeat: GifRepeat,
        colors: GifColors,
    ) -> Result<Self, ExportError> {
        let width = screen_dimension(width)?;
        let height = screen_dimension(height)?;
        if max_encoded_bytes == 0 {
            return Err(ContractError::InvalidSettings("output limit").into());
        }
        Ok(Self {
            width,
            height,
            max_encoded_bytes,
            repeat,
            colors,
            frames: GifFrames::default(),
        })
    }

    /// Selects how much of the canvas each later frame stores; the default is
    /// [`GifFrames::Changed`].
    #[must_use]
    pub const fn with_frames(mut self, frames: GifFrames) -> Self {
        self.frames = frames;
        self
    }

    /// Starts a stream by writing the header, global palette and loop extension to `sink`.
    /// Frames follow through [`GifStreamEncoder::write_frame`]; [`GifStreamEncoder::finish`]
    /// writes the trailer.
    ///
    /// # Errors
    ///
    /// Returns [`ContractError::ResourceLimitExceeded`] when the header exceeds the output
    /// ceiling or the sink's storage ceiling, and [`ExportError::Gif`] for other sink failures.
    pub fn stream_encoder<W: Write + 'static>(
        self,
        sink: W,
    ) -> Result<GifStreamEncoder<W>, ExportError> {
        let flags = Arc::new(WriteFlags::default());
        let counted = CountedWriter::new(sink, self.max_encoded_bytes, Arc::clone(&flags));
        let (mut encoder, colors) = match self.colors {
            GifColors::Monochrome {
                background,
                foreground,
            } => {
                let palette = MonochromePalette::new(background, foreground)?;
                let encoder = gif::Encoder::new(counted, self.width, self.height, palette.table())
                    .map_err(|error| gif_error(&flags, error))?;
                (encoder, ColorMapping::Monochrome(palette))
            }
            GifColors::Palette(palette) => {
                let mut table = palette.colors().to_vec();
                table.extend_from_slice(&[0, 0, 0]);
                let encoder = gif::Encoder::new(counted, self.width, self.height, &table)
                    .map_err(|error| gif_error(&flags, error))?;
                (encoder, ColorMapping::Palette(PaletteMapper::new(palette)?))
            }
            GifColors::Source => {
                let encoder = gif::Encoder::new(counted, self.width, self.height, &[])
                    .map_err(|error| gif_error(&flags, error))?;
                (encoder, ColorMapping::Source)
            }
        };
        match self.repeat {
            GifRepeat::Infinite => encoder.set_repeat(Repeat::Infinite),
            GifRepeat::Finite(0) => Ok(()),
            GifRepeat::Finite(count) => encoder.set_repeat(Repeat::Finite(count)),
        }
        .map_err(|error| gif_error(&flags, error))?;
        let planes = match &colors {
            ColorMapping::Monochrome(palette) => Some(IndexPlanes::new(
                pixel_count(self.width, self.height)?,
                palette.transparent(),
            )?),
            ColorMapping::Palette(mapper) => {
                let transparent = u8::try_from(mapper.palette().len())
                    .map_err(|_| ContractError::ArithmeticOverflow)?;
                Some(IndexPlanes::new(
                    pixel_count(self.width, self.height)?,
                    transparent,
                )?)
            }
            ColorMapping::Source => None,
        };
        Ok(GifStreamEncoder {
            encoder,
            flags,
            width: self.width,
            height: self.height,
            colors,
            frames: self.frames,
            planes,
        })
    }

    /// Returns the canvas width in pixels.
    #[must_use]
    pub const fn width(&self) -> u16 {
        self.width
    }

    /// Returns the canvas height in pixels.
    #[must_use]
    pub const fn height(&self) -> u16 {
        self.height
    }
}

fn screen_dimension(value: u32) -> Result<u16, ExportError> {
    match u16::try_from(value) {
        Ok(dimension) if dimension > 0 => Ok(dimension),
        _ => Err(ContractError::InvalidDimensions.into()),
    }
}

fn pixel_count(width: u16, height: u16) -> Result<usize, ExportError> {
    let pixels = u64::from(width)
        .checked_mul(u64::from(height))
        .ok_or(ContractError::ArithmeticOverflow)?;
    Ok(usize::try_from(pixels).map_err(|_| ContractError::ArithmeticOverflow)?)
}

fn gif_error(flags: &WriteFlags, error: gif::EncodingError) -> ExportError {
    if flags.resource_limit.load(Ordering::Acquire) {
        ExportError::Contract(ContractError::ResourceLimitExceeded)
    } else {
        ExportError::Gif(error)
    }
}

#[derive(Debug)]
enum ColorMapping {
    Monochrome(MonochromePalette),
    Palette(PaletteMapper),
    Source,
}

/// Incremental GIF encoder that owns its sink and writes one frame per call.
///
/// Invariants: every call supplies exactly `width * height` RGBA8 pixels; the canvas never
/// changes between frames; frames use disposal `Keep`. A global-palette stream retains up to three
/// index planes for its whole life: the previous frame and the current frame, each exactly
/// `width * height` bytes, and a delta plane that holds only the changed bounding box of the
/// frame being written, so at most `width * height` bytes. Every frame after the first can then
/// store only its changed region under [`GifFrames::Changed`]; the composited canvas after each
/// frame equals that frame's full index plane. Per-frame palettes
/// retain nothing between frames. Dropping an unfinished encoder discards the stream; callers
/// must also discard bytes already written.
pub struct GifStreamEncoder<W: Write + 'static> {
    encoder: gif::Encoder<CountedWriter<W>>,
    flags: Arc<WriteFlags>,
    width: u16,
    height: u16,
    colors: ColorMapping,
    frames: GifFrames,
    planes: Option<IndexPlanes>,
}

impl<W: Write + 'static> GifStreamEncoder<W> {
    /// Encodes one frame of opaque RGBA8 pixels shown for `delay_centiseconds`.
    ///
    /// Source-colour frames are quantised in place, so `rgba` may be rewritten; monochrome frames
    /// are left unchanged. Alpha is ignored. Under [`GifFrames::Changed`] the frame is cropped to
    /// the pixels whose palette index differs from the previous frame, but it is always written,
    /// so the stream holds one frame per call.
    ///
    /// # Errors
    ///
    /// Returns [`ContractError::InvalidDimensions`] when `rgba` is not exactly one canvas,
    /// [`ContractError::ResourceLimitExceeded`] when the output or sink ceiling is reached, and
    /// [`ExportError::Gif`] for other encoder or sink failures.
    pub fn write_frame(
        &mut self,
        rgba: &mut [u8],
        delay_centiseconds: u16,
    ) -> Result<(), ExportError> {
        let expected = pixel_count(self.width, self.height)?
            .checked_mul(4)
            .ok_or(ContractError::ArithmeticOverflow)?;
        if rgba.len() != expected {
            return Err(ContractError::InvalidDimensions.into());
        }
        let Self {
            encoder,
            flags,
            width,
            height,
            colors,
            frames,
            planes,
        } = self;
        let mapped = match (colors, planes.as_mut()) {
            (ColorMapping::Monochrome(palette), Some(planes)) => {
                planes.map(rgba, |pixel| palette.index_of(pixel))?;
                Some(planes)
            }
            (ColorMapping::Palette(mapper), Some(planes)) => {
                planes.map(rgba, |pixel| Ok(mapper.index_of(pixel)))?;
                Some(planes)
            }
            _ => None,
        };
        if let Some(planes) = mapped {
            return planes.write(
                encoder,
                flags,
                (*width, *height),
                *frames,
                delay_centiseconds,
            );
        }
        let mut frame = Frame::from_rgba_speed(*width, *height, rgba, SOURCE_QUANTIZATION_SPEED);
        frame.delay = delay_centiseconds;
        frame.dispose = DisposalMethod::Keep;
        encoder
            .write_frame(&frame)
            .map_err(|error| gif_error(flags, error))
    }

    /// Writes the trailer and flushes the sink, so a flush failure cannot look like success.
    ///
    /// # Errors
    ///
    /// Returns [`ContractError::ResourceLimitExceeded`] when the trailer or flush hits the
    /// output or sink ceiling, and [`ExportError::Gif`] for other failures.
    pub fn finish(self) -> Result<(), ExportError> {
        let Self { encoder, flags, .. } = self;
        let mut counted = encoder
            .into_inner()
            .map_err(|error| gif_error(&flags, error))?;
        counted
            .flush()
            .map_err(|error| gif_error(&flags, gif::EncodingError::Io(error)))?;
        drop(counted);
        if flags.failed.load(Ordering::Acquire) {
            return Err(gif_error(
                &flags,
                gif::EncodingError::Io(std::io::Error::other(
                    "GIF sink failed while releasing the stream",
                )),
            ));
        }
        Ok(())
    }
}

/// The index planes of a global-palette stream: the previous frame, the frame being written and
/// a scratch plane for the cropped frame data.
///
/// Invariants: `previous` and `current` are either empty or exactly one canvas; `previous` holds
/// the last written frame once `has_previous` is set; `transparent` is never a mapped index.
#[derive(Debug)]
struct IndexPlanes {
    previous: Vec<u8>,
    current: Vec<u8>,
    delta: Vec<u8>,
    has_previous: bool,
    transparent: u8,
}

/// The canvas rectangle a frame stores.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
struct Region {
    left: u16,
    top: u16,
    width: u16,
    height: u16,
}

impl IndexPlanes {
    fn new(pixels: usize, transparent: u8) -> Result<Self, ContractError> {
        let plane = || {
            let mut plane = Vec::new();
            plane
                .try_reserve_exact(pixels)
                .map_err(|_| ContractError::ResourceLimitExceeded)?;
            Ok::<_, ContractError>(plane)
        };
        Ok(Self {
            previous: plane()?,
            current: plane()?,
            delta: Vec::new(),
            has_previous: false,
            transparent,
        })
    }

    fn map(
        &mut self,
        rgba: &[u8],
        mut index_of: impl FnMut([u8; 3]) -> Result<u8, ContractError>,
    ) -> Result<(), ContractError> {
        self.current.clear();
        for pixel in rgba.chunks_exact(4) {
            self.current.push(index_of([pixel[0], pixel[1], pixel[2]])?);
        }
        Ok(())
    }

    /// Bounding box of indices that differ between `current` and `previous`, or `None`.
    fn changed_region(&self, width: u16) -> Result<Option<Region>, ContractError> {
        let columns = usize::from(width);
        let mut first_row = None;
        let mut last_row = 0_usize;
        let mut left = usize::MAX;
        let mut right = 0_usize;
        let rows = self
            .current
            .chunks_exact(columns)
            .zip(self.previous.chunks_exact(columns));
        for (row, (now, before)) in rows.enumerate() {
            if now == before {
                continue;
            }
            let first = now.iter().zip(before).position(|(a, b)| a != b);
            let last = now.iter().zip(before).rposition(|(a, b)| a != b);
            if let (Some(first), Some(last)) = (first, last) {
                first_row.get_or_insert(row);
                last_row = row;
                left = left.min(first);
                right = right.max(last);
            }
        }
        let Some(top) = first_row else {
            return Ok(None);
        };
        let span = |start: usize, end: usize| {
            end.checked_sub(start)
                .and_then(|length| length.checked_add(1))
                .and_then(|length| u16::try_from(length).ok())
                .ok_or(ContractError::ArithmeticOverflow)
        };
        let corner =
            |value: usize| u16::try_from(value).map_err(|_| ContractError::ArithmeticOverflow);
        Ok(Some(Region {
            left: corner(left)?,
            top: corner(top)?,
            width: span(left, right)?,
            height: span(top, last_row)?,
        }))
    }

    /// Fills `delta` with the region's indices, unchanged pixels replaced by the transparent index.
    fn crop(&mut self, region: Region, canvas_width: u16) -> Result<(), ExportError> {
        let columns = usize::from(canvas_width);
        let (left, width) = (usize::from(region.left), usize::from(region.width));
        self.delta.clear();
        self.delta
            .try_reserve(width.saturating_mul(usize::from(region.height)))
            .map_err(|_| ContractError::ResourceLimitExceeded)?;
        let top = usize::from(region.top);
        let rows = usize::from(region.height);
        for row in top..top.saturating_add(rows) {
            let start = row
                .checked_mul(columns)
                .and_then(|offset| offset.checked_add(left))
                .ok_or(ContractError::ArithmeticOverflow)?;
            let end = start
                .checked_add(width)
                .ok_or(ContractError::ArithmeticOverflow)?;
            let now = self
                .current
                .get(start..end)
                .ok_or(ContractError::InvalidDimensions)?;
            let before = self
                .previous
                .get(start..end)
                .ok_or(ContractError::InvalidDimensions)?;
            self.delta
                .extend(now.iter().zip(before).map(|(now, before)| {
                    if now == before {
                        self.transparent
                    } else {
                        *now
                    }
                }));
        }
        Ok(())
    }

    /// Fills `delta` with the cropped frame data and returns its region. An unchanged frame is
    /// one transparent pixel at the origin.
    fn delta_region(&mut self, width: u16) -> Result<Region, ExportError> {
        if let Some(region) = self.changed_region(width)? {
            self.crop(region, width)?;
            return Ok(region);
        }
        self.delta.clear();
        self.delta
            .try_reserve(1)
            .map_err(|_| ContractError::ResourceLimitExceeded)?;
        self.delta.push(self.transparent);
        Ok(Region {
            left: 0,
            top: 0,
            width: 1,
            height: 1,
        })
    }

    /// Writes `current` as the next frame, then retains it as the previous plane.
    fn write<W: Write>(
        &mut self,
        encoder: &mut gif::Encoder<CountedWriter<W>>,
        flags: &WriteFlags,
        (width, height): (u16, u16),
        frames: GifFrames,
        delay: u16,
    ) -> Result<(), ExportError> {
        let region = if frames == GifFrames::Changed && self.has_previous {
            Some(self.delta_region(width)?)
        } else {
            None
        };
        let frame = match region {
            Some(region) => Frame {
                left: region.left,
                top: region.top,
                width: region.width,
                height: region.height,
                delay,
                dispose: DisposalMethod::Keep,
                transparent: Some(self.transparent),
                buffer: Cow::Borrowed(self.delta.as_slice()),
                ..Frame::default()
            },
            None => Frame {
                width,
                height,
                delay,
                dispose: DisposalMethod::Keep,
                buffer: Cow::Borrowed(self.current.as_slice()),
                ..Frame::default()
            },
        };
        encoder
            .write_frame(&frame)
            .map_err(|error| gif_error(flags, error))?;
        std::mem::swap(&mut self.previous, &mut self.current);
        self.has_previous = true;
        Ok(())
    }
}

/// The monochrome global palette and its projection rule. Both endpoints are exact ramp entries,
/// and every other colour maps to the ramp entry nearest its projection on the
/// background-to-foreground line. The entry after the ramp is the reserved transparent index; it
/// is never produced by [`MonochromePalette::index_of`].
#[derive(Clone, Debug, Eq, PartialEq)]
struct MonochromePalette {
    background: [i64; 3],
    span: [i64; 3],
    span_squared: i64,
    steps: i64,
    transparent: u8,
    table: Vec<u8>,
}

impl MonochromePalette {
    fn new(background: [u8; 3], foreground: [u8; 3]) -> Result<Self, ContractError> {
        let background = background.map(i64::from);
        let foreground = foreground.map(i64::from);
        let mut span = [0_i64; 3];
        for (channel, value) in span.iter_mut().enumerate() {
            *value = foreground[channel] - background[channel];
        }
        let span_squared = span.iter().try_fold(0_i64, |sum, value| {
            value
                .checked_mul(*value)
                .and_then(|square| sum.checked_add(square))
        });
        let span_squared = span_squared.ok_or(ContractError::ArithmeticOverflow)?;
        let entries = if span_squared == 0 {
            1
        } else {
            MONOCHROME_ENTRIES
        };
        let steps = i64::try_from(entries.saturating_sub(1))
            .map_err(|_| ContractError::ArithmeticOverflow)?;
        let transparent = u8::try_from(entries).map_err(|_| ContractError::ArithmeticOverflow)?;
        let mut table = Vec::new();
        table
            .try_reserve_exact((entries + 1) * 3)
            .map_err(|_| ContractError::ResourceLimitExceeded)?;
        for index in 0..entries {
            let index = i64::try_from(index).map_err(|_| ContractError::ArithmeticOverflow)?;
            for channel in 0..3 {
                let offset = if steps == 0 {
                    0
                } else {
                    let scaled = span[channel]
                        .checked_mul(index)
                        .ok_or(ContractError::ArithmeticOverflow)?;
                    round_div(scaled, steps).ok_or(ContractError::ArithmeticOverflow)?
                };
                let value = background[channel]
                    .checked_add(offset)
                    .ok_or(ContractError::ArithmeticOverflow)?;
                table.push(u8::try_from(value).map_err(|_| ContractError::ArithmeticOverflow)?);
            }
        }
        for channel in background {
            table.push(u8::try_from(channel).map_err(|_| ContractError::ArithmeticOverflow)?);
        }
        Ok(Self {
            background,
            span,
            span_squared,
            steps,
            transparent,
            table,
        })
    }

    fn table(&self) -> &[u8] {
        &self.table
    }

    const fn transparent(&self) -> u8 {
        self.transparent
    }

    fn index_of(&self, pixel: [u8; 3]) -> Result<u8, ContractError> {
        if self.steps == 0 {
            return Ok(0);
        }
        let mut projection = 0_i64;
        for ((value, background), span) in pixel.iter().zip(self.background).zip(self.span) {
            let offset = i64::from(*value)
                .checked_sub(background)
                .ok_or(ContractError::ArithmeticOverflow)?;
            let term = offset
                .checked_mul(span)
                .ok_or(ContractError::ArithmeticOverflow)?;
            projection = projection
                .checked_add(term)
                .ok_or(ContractError::ArithmeticOverflow)?;
        }
        let clamped = projection.clamp(0, self.span_squared);
        let scaled = clamped
            .checked_mul(self.steps)
            .ok_or(ContractError::ArithmeticOverflow)?;
        let index =
            round_div(scaled, self.span_squared).ok_or(ContractError::ArithmeticOverflow)?;
        u8::try_from(index).map_err(|_| ContractError::ArithmeticOverflow)
    }
}

/// Rounds `numerator / denominator` half up for a positive denominator, on integers only.
fn round_div(numerator: i64, denominator: i64) -> Option<i64> {
    let doubled = numerator.checked_mul(2)?.checked_add(denominator)?;
    doubled.checked_div_euclid(denominator.checked_mul(2)?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::browser_chunk_channel;
    use crate::MAX_PALETTE_ENTRIES;
    use std::io::Cursor;
    use std::sync::{Arc, Mutex};

    const LIMIT: u64 = 1 << 20;

    fn monochrome(background: [u8; 3], foreground: [u8; 3]) -> GifColors {
        GifColors::Monochrome {
            background,
            foreground,
        }
    }

    fn plan(width: u32, height: u32, repeat: GifRepeat, colors: GifColors) -> GifExportPlan {
        GifExportPlan::new(width, height, LIMIT, repeat, colors).unwrap()
    }

    fn encode(plan: GifExportPlan, frames: &[(Vec<u8>, u16)]) -> Result<Vec<u8>, ExportError> {
        let target = Arc::new(Mutex::new(Vec::new()));
        let mut encoder = plan.stream_encoder(SharedSink(Arc::clone(&target)))?;
        for (pixels, delay) in frames {
            encoder.write_frame(&mut pixels.clone(), *delay)?;
        }
        encoder.finish()?;
        let bytes = target.lock().unwrap().clone();
        Ok(bytes)
    }

    #[derive(Debug)]
    struct SharedSink(Arc<Mutex<Vec<u8>>>);

    impl Write for SharedSink {
        fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
            self.0.lock().unwrap().extend_from_slice(bytes);
            Ok(bytes.len())
        }

        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    struct Decoded {
        width: u16,
        height: u16,
        repeat: Repeat,
        frames: Vec<(Vec<u8>, u16)>,
    }

    struct RawFrame {
        region: Region,
        transparent: Option<u8>,
        indices: Vec<u8>,
        delay: u16,
    }

    fn open(bytes: &[u8]) -> gif::Decoder<Cursor<Vec<u8>>> {
        let mut options = gif::DecodeOptions::new();
        options.set_color_output(gif::ColorOutput::RGBA);
        options.read_info(Cursor::new(bytes.to_vec())).unwrap()
    }

    /// Decodes with compositing: every frame is pasted over the previous canvas, skipping
    /// transparent pixels, so each returned frame is a full canvas of RGBA pixels.
    fn decode(bytes: &[u8]) -> Decoded {
        let mut decoder = open(bytes);
        let (width, height, repeat) = (decoder.width(), decoder.height(), decoder.repeat());
        let columns = usize::from(width);
        let mut canvas = vec![0_u8; columns * usize::from(height) * 4];
        let mut frames = Vec::new();
        while let Some(frame) = decoder.read_next_frame().unwrap() {
            for (row, source) in frame
                .buffer
                .chunks_exact(usize::from(frame.width) * 4)
                .enumerate()
            {
                for (column, pixel) in source.chunks_exact(4).enumerate() {
                    if pixel[3] != 0 {
                        let at = ((usize::from(frame.top) + row) * columns
                            + usize::from(frame.left)
                            + column)
                            * 4;
                        canvas[at..at + 4].copy_from_slice(pixel);
                    }
                }
            }
            frames.push((canvas.clone(), frame.delay));
        }
        Decoded {
            width,
            height,
            repeat,
            frames,
        }
    }

    fn decode_raw(bytes: &[u8]) -> Vec<RawFrame> {
        let mut options = gif::DecodeOptions::new();
        options.set_color_output(gif::ColorOutput::Indexed);
        let mut decoder = options.read_info(Cursor::new(bytes.to_vec())).unwrap();
        let mut frames = Vec::new();
        while let Some(frame) = decoder.read_next_frame().unwrap() {
            frames.push(RawFrame {
                region: Region {
                    left: frame.left,
                    top: frame.top,
                    width: frame.width,
                    height: frame.height,
                },
                transparent: frame.transparent,
                indices: frame.buffer.to_vec(),
                delay: frame.delay,
            });
        }
        frames
    }

    fn netscape_block(repeat: Repeat) -> Vec<u8> {
        let mut block = vec![0x21, 0xFF, 0x0B];
        block.extend_from_slice(b"NETSCAPE2.0");
        block.push(0x03);
        block.push(0x01);
        match repeat {
            Repeat::Infinite => block.extend_from_slice(&[0, 0]),
            Repeat::Finite(count) => block.extend_from_slice(&count.to_le_bytes()),
        }
        block.push(0x00);
        block
    }

    fn contains(haystack: &[u8], needle: &[u8]) -> bool {
        haystack
            .windows(needle.len())
            .any(|window| window == needle)
    }

    fn two_tone_frames() -> Vec<(Vec<u8>, u16)> {
        let black = [0, 0, 0, 255];
        let green = [0, 255, 0, 255];
        let grey = [0, 128, 0, 255];
        let frame =
            |colours: [[u8; 4]; 3]| -> Vec<u8> { colours.iter().flatten().copied().collect() };
        vec![
            (frame([black, green, grey]), 5),
            (frame([green, black, black]), 10),
            (frame([black, black, green]), 50),
        ]
    }

    #[test]
    fn monochrome_round_trip_keeps_frame_count_delays_and_exact_endpoints() {
        let frames = two_tone_frames();
        let bytes = encode(
            plan(
                3,
                1,
                GifRepeat::Infinite,
                monochrome([0, 0, 0], [0, 255, 0]),
            ),
            &frames,
        )
        .unwrap();
        assert!(bytes.starts_with(b"GIF89a"));
        let decoded = decode(&bytes);
        assert_eq!((decoded.width, decoded.height), (3, 1));
        assert_eq!(decoded.repeat, Repeat::Infinite);
        let delays: Vec<u16> = decoded.frames.iter().map(|(_, delay)| *delay).collect();
        assert_eq!(delays, [5, 10, 50]);
        assert_eq!(decoded.frames[0].0[..4], [0, 0, 0, 255]);
        assert_eq!(decoded.frames[0].0[4..8], [0, 255, 0, 255]);
        assert_eq!(decoded.frames[1].0[..4], [0, 255, 0, 255]);
        assert_eq!(decoded.frames[1].0[4..8], [0, 0, 0, 255]);
        let mid = &decoded.frames[0].0[8..12];
        assert_eq!(mid[0], 0);
        assert!(mid[1].abs_diff(128) <= 1);
        assert_eq!(mid[3], 255);
    }

    #[test]
    fn loop_extension_is_written_for_each_repeat_case() {
        let frames = two_tone_frames();
        let colours = monochrome([0, 0, 0], [255, 255, 255]);
        for repeat in [Repeat::Infinite, Repeat::Finite(3), Repeat::Finite(1)] {
            let loop_repeat = match repeat {
                Repeat::Infinite => GifRepeat::Infinite,
                Repeat::Finite(count) => GifRepeat::Finite(count),
            };
            let bytes = encode(plan(3, 1, loop_repeat, colours.clone()), &frames).unwrap();
            assert!(contains(&bytes, &netscape_block(repeat)));
            assert_eq!(decode(&bytes).repeat, repeat);
        }
        let once = encode(plan(3, 1, GifRepeat::Finite(0), colours), &frames).unwrap();
        assert!(!contains(&once, b"NETSCAPE2.0"));
        assert_eq!(decode(&once).repeat, Repeat::Finite(0));
        assert_eq!(decode(&once).frames.len(), 3);
    }

    #[test]
    fn equal_endpoints_use_a_single_entry_palette() {
        let palette = MonochromePalette::new([9, 8, 7], [9, 8, 7]).unwrap();
        assert_eq!(palette.table(), &[9, 8, 7, 9, 8, 7]);
        assert_eq!(palette.transparent(), 1);
        assert_eq!(palette.index_of([200, 1, 3]).unwrap(), 0);
        let bytes = encode(
            plan(2, 1, GifRepeat::Finite(0), monochrome([9, 8, 7], [9, 8, 7])),
            &[(vec![9, 8, 7, 255, 9, 8, 7, 255], 10)],
        )
        .unwrap();
        assert_eq!(decode(&bytes).frames[0].0, [9, 8, 7, 255, 9, 8, 7, 255]);
    }

    #[test]
    fn palette_interpolates_and_projects_to_the_nearest_entry() {
        let palette = MonochromePalette::new([0, 0, 0], [255, 128, 0]).unwrap();
        assert_eq!(palette.table().len(), 256 * 3);
        assert_eq!(palette.transparent(), 255);
        assert_eq!(&palette.table()[..3], &[0, 0, 0]);
        assert_eq!(&palette.table()[254 * 3..255 * 3], &[255, 128, 0]);
        assert_eq!(palette.index_of([0, 0, 0]).unwrap(), 0);
        assert_eq!(palette.index_of([255, 128, 0]).unwrap(), 254);
        assert_eq!(palette.index_of([128, 64, 0]).unwrap(), 127);
        assert_eq!(palette.index_of([255, 0, 255]).unwrap(), 203);
        assert_eq!(palette.index_of([0, 255, 0]).unwrap(), 102);
        let mid_index = palette.index_of([128, 64, 0]).unwrap();
        let entry = &palette.table()[usize::from(mid_index) * 3..][..3];
        assert!(entry[0].abs_diff(128) <= 1 && entry[1].abs_diff(64) <= 1 && entry[2] == 0);
    }

    #[test]
    fn no_pixel_maps_to_the_transparent_index() {
        let palette = MonochromePalette::new([0, 0, 0], [255, 255, 255]).unwrap();
        for value in 0..=255_u8 {
            assert!(palette.index_of([value, value, value]).unwrap() < palette.transparent());
        }
        assert_eq!(palette.index_of([255, 255, 255]).unwrap(), 254);
    }

    #[test]
    fn round_div_rounds_half_up_on_integers() {
        assert_eq!(round_div(5, 2), Some(3));
        assert_eq!(round_div(-1, 2), Some(0));
        assert_eq!(round_div(4, 3), Some(1));
        assert_eq!(round_div(5, 0), None);
    }

    #[test]
    fn source_colour_round_trip_is_deterministic_and_keeps_timing() {
        let frames: Vec<(Vec<u8>, u16)> = (0..4_u8)
            .map(|shade| {
                let pixels = (0..12_u8)
                    .flat_map(|pixel| {
                        [
                            shade.wrapping_mul(40).wrapping_add(pixel * 9),
                            pixel * 17,
                            shade * 60,
                            255,
                        ]
                    })
                    .collect();
                (pixels, u16::from(shade) * 10 + 10)
            })
            .collect();
        let build = || encode(plan(4, 3, GifRepeat::Infinite, GifColors::Source), &frames).unwrap();
        let first = build();
        assert_eq!(first, build());
        let decoded = decode(&first);
        assert_eq!((decoded.width, decoded.height), (4, 3));
        let delays: Vec<u16> = decoded.frames.iter().map(|(_, delay)| *delay).collect();
        assert_eq!(delays, [10, 20, 30, 40]);
    }

    #[test]
    fn monochrome_output_is_byte_identical_across_encodes() {
        let frames = two_tone_frames();
        let colours = monochrome([10, 20, 30], [200, 210, 220]);
        let first = encode(plan(3, 1, GifRepeat::Finite(2), colours.clone()), &frames).unwrap();
        let second = encode(plan(3, 1, GifRepeat::Finite(2), colours), &frames).unwrap();
        assert_eq!(first, second);
    }

    #[test]
    fn browser_chunks_and_direct_sink_produce_identical_bytes() {
        let frames = two_tone_frames();
        let colours = monochrome([0, 0, 0], [255, 255, 255]);
        let direct = encode(plan(3, 1, GifRepeat::Infinite, colours.clone()), &frames).unwrap();
        let (writer, drain) = browser_chunk_channel(7, LIMIT).unwrap();
        let mut encoder = plan(3, 1, GifRepeat::Infinite, colours)
            .stream_encoder(writer)
            .unwrap();
        let mut streamed = Vec::new();
        for (pixels, delay) in &frames {
            encoder.write_frame(&mut pixels.clone(), *delay).unwrap();
            for chunk in drain.drain().unwrap() {
                streamed.extend(chunk);
            }
        }
        encoder.finish().unwrap();
        for chunk in drain.take_remaining().unwrap() {
            streamed.extend(chunk);
        }
        assert_eq!(streamed, direct);
    }

    #[test]
    fn dimensions_above_the_gif_limit_are_typed_errors() {
        assert!(matches!(
            GifExportPlan::new(65_536, 1, LIMIT, GifRepeat::Infinite, GifColors::Source),
            Err(ExportError::Contract(ContractError::InvalidDimensions))
        ));
        assert!(matches!(
            GifExportPlan::new(1, 65_536, LIMIT, GifRepeat::Infinite, GifColors::Source),
            Err(ExportError::Contract(ContractError::InvalidDimensions))
        ));
        assert!(matches!(
            GifExportPlan::new(0, 1, LIMIT, GifRepeat::Infinite, GifColors::Source),
            Err(ExportError::Contract(ContractError::InvalidDimensions))
        ));
        let largest = GifExportPlan::new(65_535, 1, LIMIT, GifRepeat::Infinite, GifColors::Source);
        assert_eq!(largest.unwrap().width(), 65_535);
        assert!(matches!(
            GifExportPlan::new(1, 1, 0, GifRepeat::Infinite, GifColors::Source),
            Err(ExportError::Contract(ContractError::InvalidSettings(_)))
        ));
    }

    #[test]
    fn wrong_frame_length_is_rejected_before_any_write() {
        let mut encoder = plan(2, 2, GifRepeat::Infinite, GifColors::Source)
            .stream_encoder(Vec::new())
            .unwrap();
        assert!(matches!(
            encoder.write_frame(&mut [0; 12], 10),
            Err(ExportError::Contract(ContractError::InvalidDimensions))
        ));
    }

    #[test]
    fn output_limit_is_a_typed_resource_error() {
        let frames = two_tone_frames();
        let small = GifExportPlan::new(
            3,
            1,
            40,
            GifRepeat::Infinite,
            monochrome([0, 0, 0], [255, 255, 255]),
        )
        .unwrap();
        let result = encode(small, &frames);
        assert!(matches!(
            result,
            Err(ExportError::Contract(ContractError::ResourceLimitExceeded))
        ));
    }

    const WIDTH: u16 = 16;
    const HEIGHT: u16 = 12;
    const CANVAS_DELAYS: [u16; 5] = [3, 7, 11, 2, 40];

    fn canvas(shade: impl Fn(u16, u16) -> u8) -> Vec<u8> {
        let mut pixels = Vec::new();
        for y in 0..HEIGHT {
            for x in 0..WIDTH {
                let value = shade(x, y);
                pixels.extend_from_slice(&[value, value, value, 255]);
            }
        }
        pixels
    }

    fn background(x: u16, y: u16) -> u8 {
        u8::try_from(30 + (x * 7 + y * 3) % 50).unwrap()
    }

    fn animation(frame: impl Fn(usize, u16, u16) -> u8) -> Vec<(Vec<u8>, u16)> {
        CANVAS_DELAYS
            .iter()
            .enumerate()
            .map(|(index, delay)| (canvas(|x, y| frame(index, x, y)), *delay))
            .collect()
    }

    fn moving_block() -> Vec<(Vec<u8>, u16)> {
        animation(|index, x, y| {
            let left = u16::try_from(index).unwrap() * 2;
            if (left..left + 4).contains(&x) && (4..7).contains(&y) {
                220
            } else {
                background(x, y)
            }
        })
    }

    fn fully_static() -> Vec<(Vec<u8>, u16)> {
        animation(|_, x, y| background(x, y))
    }

    fn every_pixel_changes() -> Vec<(Vec<u8>, u16)> {
        animation(|index, x, y| {
            let base = usize::from(x * 5 + y * 11) + index * 60;
            u8::try_from(base % 256).unwrap()
        })
    }

    fn corner_changes() -> Vec<(Vec<u8>, u16)> {
        animation(|index, x, y| match (index, x, y) {
            (2, 15, 11) | (3, 0, 0) => 250,
            _ => background(x, y),
        })
    }

    fn greys() -> GifColors {
        monochrome([0, 0, 0], [255, 255, 255])
    }

    fn encode_canvas(frames: GifFrames, animation: &[(Vec<u8>, u16)]) -> Vec<u8> {
        let plan = plan(WIDTH.into(), HEIGHT.into(), GifRepeat::Infinite, greys());
        encode(plan.with_frames(frames), animation).unwrap()
    }

    #[test]
    fn changed_frames_composite_to_the_same_pixels_as_full_frames() {
        let cases = [
            ("moving block", moving_block()),
            ("fully static", fully_static()),
            ("every pixel changes", every_pixel_changes()),
            ("corner pixel", corner_changes()),
        ];
        for (name, animation) in cases {
            let full = decode(&encode_canvas(GifFrames::Full, &animation));
            let changed = decode(&encode_canvas(GifFrames::Changed, &animation));
            assert_eq!(full.frames.len(), animation.len(), "{name}");
            assert_eq!(changed.frames.len(), animation.len(), "{name}");
            for (index, (full, changed)) in full.frames.iter().zip(&changed.frames).enumerate() {
                assert_eq!(full, changed, "{name}: frame {index}");
                assert_eq!(full.1, CANVAS_DELAYS[index], "{name}: delay {index}");
                assert!(
                    full.0.chunks_exact(4).all(|pixel| pixel[3] == 255),
                    "{name}"
                );
            }
            assert_eq!(changed.repeat, Repeat::Infinite, "{name}");
            assert_eq!((changed.width, changed.height), (WIDTH, HEIGHT), "{name}");
        }
    }

    #[test]
    fn changed_frames_are_smaller_when_little_changes() {
        for animation in [moving_block(), fully_static(), corner_changes()] {
            let full = encode_canvas(GifFrames::Full, &animation);
            let changed = encode_canvas(GifFrames::Changed, &animation);
            assert!(
                changed.len() < full.len(),
                "{} !< {}",
                changed.len(),
                full.len()
            );
        }
    }

    #[test]
    fn changed_frame_regions_follow_the_changed_indices() {
        let transparent = Some(255);
        let whole = Region {
            left: 0,
            top: 0,
            width: WIDTH,
            height: HEIGHT,
        };
        let block = decode_raw(&encode_canvas(GifFrames::Changed, &moving_block()));
        assert_eq!(block[0].region, whole);
        assert_eq!(block[0].transparent, None);
        let moved = Region {
            left: 0,
            top: 4,
            width: 6,
            height: 3,
        };
        assert_eq!(block[1].region, moved);
        assert_eq!(block[1].transparent, transparent);
        assert_eq!(block[1].indices.len(), 18);
        assert!(block[1].indices.contains(&255));

        let still = decode_raw(&encode_canvas(GifFrames::Changed, &fully_static()));
        assert_eq!(still.len(), CANVAS_DELAYS.len());
        for (frame, delay) in still.iter().zip(CANVAS_DELAYS).skip(1) {
            let single = Region {
                left: 0,
                top: 0,
                width: 1,
                height: 1,
            };
            assert_eq!(frame.region, single);
            assert_eq!(frame.indices, [255]);
            assert_eq!(frame.transparent, transparent);
            assert_eq!(frame.delay, delay);
        }

        let every = decode_raw(&encode_canvas(GifFrames::Changed, &every_pixel_changes()));
        for frame in &every[1..] {
            assert_eq!(frame.region, whole);
            assert!(!frame.indices.contains(&255));
        }

        let corner = decode_raw(&encode_canvas(GifFrames::Changed, &corner_changes()));
        let last = Region {
            left: WIDTH - 1,
            top: HEIGHT - 1,
            width: 1,
            height: 1,
        };
        assert_eq!(corner[1].region.width, 1);
        assert_eq!(corner[1].indices, [255]);
        assert_eq!(corner[2].region, last);
        assert_eq!(corner[2].indices.len(), 1);
        assert_ne!(corner[2].indices[0], 255);
        assert_eq!(corner[3].region, whole);
        assert_eq!(
            corner[3]
                .indices
                .iter()
                .filter(|index| **index != 255)
                .count(),
            2
        );
        assert_eq!(corner[4].region.width, 1);
        assert_eq!((corner[4].region.left, corner[4].region.top), (0, 0));
    }

    #[test]
    fn full_frames_cover_the_canvas_without_transparency() {
        let raw = decode_raw(&encode_canvas(GifFrames::Full, &moving_block()));
        for frame in &raw {
            assert_eq!(frame.region.width, WIDTH);
            assert_eq!(frame.region.height, HEIGHT);
            assert_eq!(frame.transparent, None);
            assert!(!frame.indices.contains(&255));
        }
    }

    #[test]
    fn per_frame_palettes_ignore_the_changed_policy() {
        let animation = moving_block();
        let build = |frames| {
            let plan = plan(
                WIDTH.into(),
                HEIGHT.into(),
                GifRepeat::Infinite,
                GifColors::Source,
            );
            encode(plan.with_frames(frames), &animation).unwrap()
        };
        assert_eq!(build(GifFrames::Changed), build(GifFrames::Full));
        let raw = decode_raw(&build(GifFrames::Changed));
        assert!(raw.iter().all(|frame| frame.region.width == WIDTH));
    }

    #[test]
    fn changed_streams_are_deterministic_and_default_to_changed() {
        let animation = moving_block();
        let first = encode_canvas(GifFrames::Changed, &animation);
        assert_eq!(first, encode_canvas(GifFrames::Changed, &animation));
        let default_plan = plan(WIDTH.into(), HEIGHT.into(), GifRepeat::Infinite, greys());
        assert_eq!(encode(default_plan, &animation).unwrap(), first);
        assert_eq!(GifFrames::default(), GifFrames::Changed);
    }

    #[test]
    fn changed_frames_keep_the_loop_count() {
        let animation = fully_static();
        for repeat in [
            GifRepeat::Finite(0),
            GifRepeat::Finite(4),
            GifRepeat::Infinite,
        ] {
            let bytes = encode(
                plan(WIDTH.into(), HEIGHT.into(), repeat, greys()),
                &animation,
            )
            .unwrap();
            let expected = match repeat {
                GifRepeat::Infinite => Repeat::Infinite,
                GifRepeat::Finite(count) => Repeat::Finite(count),
            };
            assert_eq!(decode(&bytes).repeat, expected);
        }
    }

    #[test]
    fn changed_streams_stop_at_the_output_ceiling() {
        let animation = moving_block();
        let complete = encode_canvas(GifFrames::Changed, &animation);
        let limited = |limit: u64| {
            let plan = GifExportPlan::new(
                WIDTH.into(),
                HEIGHT.into(),
                limit,
                GifRepeat::Infinite,
                greys(),
            )
            .unwrap();
            encode(plan, &animation)
        };
        let exact = u64::try_from(complete.len()).unwrap();
        assert_eq!(limited(exact).unwrap(), complete);
        assert!(matches!(
            limited(exact - 1),
            Err(ExportError::Contract(ContractError::ResourceLimitExceeded))
        ));
    }

    fn colour_canvas(shade: impl Fn(u16, u16) -> [u8; 3]) -> Vec<u8> {
        let mut pixels = Vec::new();
        for y in 0..HEIGHT {
            for x in 0..WIDTH {
                let [red, green, blue] = shade(x, y);
                pixels.extend_from_slice(&[red, green, blue, 255]);
            }
        }
        pixels
    }

    fn few_colours() -> Vec<(Vec<u8>, u16)> {
        CANVAS_DELAYS
            .iter()
            .enumerate()
            .map(|(index, delay)| {
                let left = u16::try_from(index).unwrap() * 2;
                let canvas = colour_canvas(|x, y| {
                    if (left..left + 4).contains(&x) && (4..7).contains(&y) {
                        [250, 200, 20]
                    } else if (x + y) % 5 == 0 {
                        [20, 40, 90]
                    } else {
                        [3, 3, 8]
                    }
                });
                (canvas, *delay)
            })
            .collect()
    }

    fn many_colours() -> Vec<(Vec<u8>, u16)> {
        CANVAS_DELAYS
            .iter()
            .enumerate()
            .map(|(index, delay)| {
                let canvas = colour_canvas(|x, y| {
                    let shift = u16::try_from(index).unwrap();
                    let value = |scale: u16, offset: u16| {
                        u8::try_from((x * scale + y * offset + shift * 17) % 256).unwrap()
                    };
                    if y < 4 {
                        [3, 3, 8]
                    } else {
                        [value(13, 7), value(5, 19), value(11, 3)]
                    }
                });
                (canvas, *delay)
            })
            .collect()
    }

    fn trained(animation: &[(Vec<u8>, u16)]) -> GifPalette {
        let samples: Vec<[u8; 3]> = animation
            .iter()
            .flat_map(|(pixels, _)| pixels.chunks_exact(4).map(|p| [p[0], p[1], p[2]]))
            .collect();
        GifPalette::train(&samples, [3, 3, 8]).unwrap()
    }

    fn encode_palette(frames: GifFrames, animation: &[(Vec<u8>, u16)]) -> Vec<u8> {
        let colors = GifColors::Palette(trained(animation));
        let plan = plan(WIDTH.into(), HEIGHT.into(), GifRepeat::Infinite, colors);
        encode(plan.with_frames(frames), animation).unwrap()
    }

    #[test]
    fn an_exact_palette_round_trips_every_pixel_in_both_frame_policies() {
        let animation = few_colours();
        let palette = trained(&animation);
        assert_eq!(palette.len(), 3);
        for frames in [GifFrames::Full, GifFrames::Changed] {
            let decoded = decode(&encode_palette(frames, &animation));
            assert_eq!(decoded.frames.len(), animation.len());
            for ((expected, delay), (actual, decoded_delay)) in
                animation.iter().zip(&decoded.frames)
            {
                assert_eq!(expected, actual);
                assert_eq!(delay, decoded_delay);
            }
        }
        let raw = decode_raw(&encode_palette(GifFrames::Changed, &animation));
        assert_eq!(raw[1].transparent, Some(3));
        assert!(raw[1].region.width < WIDTH);
    }

    #[test]
    fn a_trained_palette_composites_identically_in_both_policies_and_stays_within_256_entries() {
        let animation = many_colours();
        let palette = trained(&animation);
        assert_eq!(palette.len(), MAX_PALETTE_ENTRIES);
        let full = encode_palette(GifFrames::Full, &animation);
        let changed = encode_palette(GifFrames::Changed, &animation);
        assert_eq!(decode(&full).frames, decode(&changed).frames);
        assert_eq!(changed, encode_palette(GifFrames::Changed, &animation));
        let decoder = open(&changed);
        assert!(decoder
            .global_palette()
            .is_some_and(|table| table.len() == 256 * 3));
        let raw = decode_raw(&changed);
        assert!(raw
            .iter()
            .skip(1)
            .all(|frame| frame.transparent == Some(255)));
        assert!(raw
            .iter()
            .all(|frame| !frame.indices.contains(&255) || frame.transparent == Some(255)));
        let composite = decode(&changed);
        let total: u64 = animation
            .iter()
            .zip(&composite.frames)
            .flat_map(|((expected, _), (actual, _))| {
                expected.chunks_exact(4).zip(actual.chunks_exact(4))
            })
            .map(|(a, b)| {
                (0..3)
                    .map(|channel| u64::from(a[channel].abs_diff(b[channel])).pow(2))
                    .sum::<u64>()
            })
            .sum();
        let pixels = u64::try_from(animation.len() * usize::from(WIDTH * HEIGHT)).unwrap();
        assert!(
            total / pixels < 100,
            "mean squared error {}",
            total / pixels
        );
    }

    #[derive(Debug)]
    struct FailingSink;

    impl Write for FailingSink {
        fn write(&mut self, _: &[u8]) -> std::io::Result<usize> {
            Err(std::io::Error::other("disk full"))
        }

        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    #[test]
    fn sink_failures_are_reported_as_gif_errors() {
        let result = plan(3, 1, GifRepeat::Infinite, GifColors::Source).stream_encoder(FailingSink);
        assert!(matches!(result, Err(ExportError::Gif(_))));
    }
}
