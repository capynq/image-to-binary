use std::io::Cursor;

use image::codecs::gif::{GifDecoder, GifEncoder};
use image::{AnimationDecoder, Delay, Frame, ImageBuffer, Rgba};
use image_to_binary_core::{ContractError, Generation, Sampling};
use image_to_binary_processing::{
    decode_animation, ColorMode, DecodeLimits, RenderStyle, SampleCell, TemporalFilter,
};

use super::track::TrackKey;
use super::*;

const WIDTH: u32 = 80;
const HEIGHT: u32 = 40;
const CELL_SIZE: u32 = 5;
const FRAMES: u32 = 5;
const DELAYS_MS: [u32; 5] = [100, 200, 50, 300, 70];

fn g(value: u64) -> Generation {
    Generation::new(value)
}

fn colour(cell: u32, frame: u32) -> [u8; 4] {
    let channel =
        |scale: u32, offset: u32| u8::try_from((cell * scale + frame * offset) % 256).unwrap();
    [channel(37, 11), channel(23, 29), channel(11, 53), 255]
}

fn colourful_gif() -> Vec<u8> {
    let mut output = Cursor::new(Vec::new());
    let mut encoder = GifEncoder::new(&mut output);
    let frames: Vec<Frame> = (0..FRAMES)
        .map(|frame| {
            let image = ImageBuffer::from_fn(WIDTH, HEIGHT, |x, y| {
                let cell = (y / CELL_SIZE) * (WIDTH / CELL_SIZE) + x / CELL_SIZE;
                Rgba(if frame > 0 && cell % 9 == 0 {
                    colour(cell, 0)
                } else {
                    colour(cell, frame)
                })
            });
            let delay = DELAYS_MS[usize::try_from(frame).unwrap()];
            Frame::from_parts(image, 0, 0, Delay::from_numer_denom_ms(delay, 1))
        })
        .collect();
    encoder.encode_frames(frames).unwrap();
    drop(encoder);
    output.into_inner()
}

fn session() -> Session {
    let animation = decode_animation(&colourful_gif(), DecodeLimits::default())
        .unwrap()
        .expect("multi-frame GIF");
    Session::new_animation(&animation).unwrap()
}

fn source_colour() -> PreviewSettings {
    let style = RenderStyle {
        color: ColorMode::Source,
        ..RenderStyle::default()
    };
    PreviewSettings::new(5, 10, 128, Sampling::Classic)
        .unwrap()
        .with_style(style)
        .unwrap()
}

fn export(session: &mut Session, generation: u64, settings: PreviewSettings) -> Vec<u8> {
    session
        .start_export_as(g(generation), settings, OutputKind::Gif)
        .unwrap();
    let mut bytes = Vec::new();
    while session.stage().unwrap() != Stage::Ready {
        session.advance(g(generation), u64::MAX).unwrap();
        for chunk in session.drain_export(g(generation)).unwrap() {
            bytes.extend(chunk);
        }
    }
    for chunk in session.finish_export(g(generation)).unwrap() {
        bytes.extend(chunk);
    }
    bytes
}

fn preview(
    session: &mut Session,
    generation: u64,
    frame: usize,
    settings: PreviewSettings,
) -> Vec<u8> {
    session
        .start_preview_frame(g(generation), frame, settings)
        .unwrap();
    while session.stage().unwrap() != Stage::Ready {
        session.advance(g(generation), u64::MAX).unwrap();
    }
    session
        .finish(g(generation))
        .unwrap()
        .take_pixels()
        .unwrap()
}

/* Counts of a GIF's colour tables and image blocks, read straight from the block structure. */
#[derive(Debug, Default, Eq, PartialEq)]
struct Layout {
    global_entries: usize,
    local_tables: usize,
    images: usize,
}

fn layout(bytes: &[u8]) -> Layout {
    let table_entries = |flags: u8| 2_usize << (flags & 7);
    let mut layout = Layout::default();
    let flags = bytes[10];
    if flags & 0x80 != 0 {
        layout.global_entries = table_entries(flags);
    }
    let mut at = 13 + layout.global_entries * 3;
    let skip_blocks = |mut at: usize| {
        while bytes[at] != 0 {
            at += usize::from(bytes[at]) + 1;
        }
        at + 1
    };
    loop {
        match bytes[at] {
            0x21 => at = skip_blocks(at + 2),
            0x2C => {
                layout.images += 1;
                let flags = bytes[at + 9];
                at += 10;
                if flags & 0x80 != 0 {
                    layout.local_tables += 1;
                    at += table_entries(flags) * 3;
                }
                at = skip_blocks(at + 1);
            }
            _ => return layout,
        }
    }
}

fn decode(bytes: &[u8]) -> Vec<image::Frame> {
    GifDecoder::new(Cursor::new(bytes))
        .unwrap()
        .into_frames()
        .collect_frames()
        .unwrap()
}

fn mean_squared_error(frame: &image::Frame, rendered: &[u8]) -> u64 {
    let pixels = frame.buffer().as_raw();
    assert_eq!(pixels.len(), rendered.len());
    let total: u64 = pixels
        .chunks_exact(4)
        .zip(rendered.chunks_exact(4))
        .map(|(a, b)| {
            (0..3)
                .map(|channel| u64::from(a[channel].abs_diff(b[channel])).pow(2))
                .sum::<u64>()
        })
        .sum();
    total / u64::try_from(pixels.len() / 4).unwrap()
}

#[test]
fn identity_source_colour_export_uses_one_global_palette_and_keeps_timing() {
    let mut session = session();
    let bytes = export(&mut session, 1, source_colour());
    let found = layout(&bytes);
    assert_eq!(found.images, 5);
    assert_eq!(found.local_tables, 0);
    assert_eq!(found.global_entries, 256);
    let frames = decode(&bytes);
    assert_eq!(frames.len(), 5);
    for (frame, delay) in frames.iter().zip(DELAYS_MS) {
        assert_eq!(frame.delay().numer_denom_ms().0, delay);
    }
}

#[test]
fn identity_source_colour_export_is_deterministic_across_sessions_and_reruns() {
    let first = export(&mut session(), 1, source_colour());
    assert_eq!(first, export(&mut session(), 1, source_colour()));
    let mut reused = session();
    assert_eq!(first, export(&mut reused, 1, source_colour()));
    assert_eq!(first, export(&mut reused, 2, source_colour()));
}

#[test]
fn global_palette_frames_stay_close_to_the_rendered_colours() {
    let mut session = session();
    let settings = source_colour();
    let bytes = export(&mut session, 1, settings);
    for (index, frame) in decode(&bytes).iter().enumerate() {
        let generation = 100 + u64::try_from(index).unwrap();
        let rendered = preview(&mut session, generation, index, settings);
        let error = mean_squared_error(frame, &rendered);
        assert!(error < 250, "frame {index}: mean squared error {error}");
    }
}

fn frame_bytes() -> u64 {
    let cells = usize::try_from((WIDTH / CELL_SIZE) * (HEIGHT / CELL_SIZE)).unwrap();
    u64::try_from(cells * std::mem::size_of::<SampleCell>()).unwrap()
}

fn set_track_limit(session: &mut Session, limit_bytes: u64) {
    session
        .live
        .as_mut()
        .unwrap()
        .track
        .set_limit_bytes(limit_bytes);
}

fn drain_gif(session: &mut Session, generation: u64) -> Vec<u8> {
    let mut bytes = Vec::new();
    while session.stage().unwrap() != Stage::Ready {
        session.advance(g(generation), u64::MAX).unwrap();
        for chunk in session.drain_export(g(generation)).unwrap() {
            bytes.extend(chunk);
        }
    }
    for chunk in session.finish_export(g(generation)).unwrap() {
        bytes.extend(chunk);
    }
    bytes
}

fn assert_per_frame_palettes(bytes: &[u8]) {
    let found = layout(bytes);
    assert_eq!(found.images, 5);
    assert_eq!(found.local_tables, 5);
    assert_eq!(decode(bytes).len(), 5);
}

#[test]
fn an_identity_track_that_cannot_fit_skips_tracking_and_uses_per_frame_palettes() {
    let mut session = session();
    set_track_limit(&mut session, frame_bytes() * 2);
    let stage = session
        .start_export_as(g(1), source_colour(), OutputKind::Gif)
        .unwrap();
    assert_eq!(stage, Stage::Encoding);
    let bytes = drain_gif(&mut session, 1);
    assert_per_frame_palettes(&bytes);
    assert_eq!(session.live.as_ref().unwrap().track.retained_bytes(), 0);
    let mut roomy = self::session();
    let global = export(&mut roomy, 1, source_colour());
    assert_ne!(bytes, global);
}

#[test]
fn an_identity_track_that_just_fits_is_tracked() {
    let mut session = session();
    set_track_limit(&mut session, frame_bytes() * u64::from(FRAMES));
    let stage = session
        .start_export_as(g(1), source_colour(), OutputKind::Gif)
        .unwrap();
    assert_eq!(stage, Stage::Sampling);
    let found = layout(&drain_gif(&mut session, 1));
    assert_eq!((found.images, found.local_tables), (5, 0));
}

#[test]
fn a_track_that_stops_fitting_while_sampling_falls_back_to_per_frame_palettes() {
    let mut session = session();
    let stage = session
        .start_export_as(g(1), source_colour(), OutputKind::Gif)
        .unwrap();
    assert_eq!(stage, Stage::Sampling);
    set_track_limit(&mut session, frame_bytes() * 2);
    let bytes = drain_gif(&mut session, 1);
    assert_per_frame_palettes(&bytes);
    assert_eq!(session.live.as_ref().unwrap().track.retained_bytes(), 0);
}

#[test]
fn a_filtered_export_that_cannot_fit_fails_before_sampling() {
    let mut session = session();
    set_track_limit(&mut session, 1);
    let settings = source_colour().with_temporal(TemporalFilter::new(8).unwrap());
    let error = session
        .start_export_as(g(1), settings, OutputKind::Gif)
        .unwrap_err();
    assert_eq!(
        error,
        SessionError::Contract(ContractError::ResourceLimitExceeded)
    );
    assert_eq!(session.stage().unwrap(), Stage::Idle);
    assert_eq!(session.live.as_ref().unwrap().track.retained_bytes(), 0);
}

#[test]
fn a_filtered_export_that_stops_fitting_while_sampling_still_fails_with_the_resource_limit() {
    let mut session = session();
    let settings = source_colour().with_temporal(TemporalFilter::new(8).unwrap());
    session
        .start_export_as(g(1), settings, OutputKind::Gif)
        .unwrap();
    set_track_limit(&mut session, frame_bytes() * 2);
    let error = loop {
        if let Err(error) = session.advance(g(1), u64::MAX) {
            break error;
        }
    };
    assert_eq!(
        error,
        SessionError::Contract(ContractError::ResourceLimitExceeded)
    );
}

#[test]
fn monochrome_identity_export_still_builds_no_track() {
    let mut session = session();
    let settings = PreviewSettings::new(5, 10, 128, Sampling::Classic).unwrap();
    let bytes = export(&mut session, 1, settings);
    assert_eq!(layout(&bytes).local_tables, 0);
    assert_eq!(layout(&bytes).images, 5);
    let live = session.live.as_ref().unwrap();
    assert_eq!(live.track.completed(TrackKey::new(settings, 5)), 0);
}

#[test]
fn filtered_source_colour_export_uses_the_filtered_track_and_one_palette() {
    let mut session = session();
    let settings = source_colour().with_temporal(TemporalFilter::new(8).unwrap());
    let bytes = export(&mut session, 1, settings);
    let found = layout(&bytes);
    assert_eq!((found.images, found.local_tables), (5, 0));
    assert_eq!(decode(&bytes).len(), 5);
}
