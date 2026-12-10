use std::io::Cursor;
use std::sync::Arc;

use image::codecs::gif::GifEncoder;
use image::{AnimationDecoder, Delay, Frame, ImageBuffer, Rgba};
use image_to_binary_core::{ContractError, Dimensions, Generation, Ramp, RenderMode, Sampling};
use image_to_binary_processing::{decode_animation, DecodeLimits, DecodedSource, SampleGrid};

use super::track::TrackKey;
use super::*;

const WIDTH: u32 = 20;
const HEIGHT: u32 = 10;
const CELLS: usize = 8;
const CELL_SIZE: u32 = 5;
const BAND: u8 = 10;
const FRAME_READS: u64 = 8;

/* Per-cell grey levels of each frame: small flicker below the band, and a jump of cell 0 at frame 2. */
const SHADES: [[u8; CELLS]; 6] = [
    [60, 124, 140, 180, 220, 30, 132, 200],
    [66, 132, 146, 174, 226, 24, 124, 194],
    [150, 124, 140, 180, 220, 30, 132, 200],
    [144, 132, 146, 174, 226, 24, 124, 194],
    [150, 124, 140, 180, 220, 36, 132, 200],
    [60, 132, 146, 174, 226, 24, 124, 194],
];

fn g(value: u64) -> Generation {
    Generation::new(value)
}

fn flicker_gif() -> Vec<u8> {
    let mut output = Cursor::new(Vec::new());
    let mut encoder = GifEncoder::new(&mut output);
    let frames: Vec<Frame> = SHADES
        .iter()
        .map(|shades| {
            let image = ImageBuffer::from_fn(WIDTH, HEIGHT, |x, y| {
                let cell =
                    usize::try_from((y / CELL_SIZE) * (WIDTH / CELL_SIZE) + x / CELL_SIZE).unwrap();
                let shade = shades[cell];
                Rgba([shade, shade, shade, 255])
            });
            Frame::from_parts(image, 0, 0, Delay::from_numer_denom_ms(100, 1))
        })
        .collect();
    encoder.encode_frames(frames).unwrap();
    drop(encoder);
    output.into_inner()
}

fn flicker_session() -> Session {
    let animation = decode_animation(&flicker_gif(), DecodeLimits::default())
        .unwrap()
        .expect("multi-frame GIF");
    Session::new_animation(&animation).unwrap()
}

fn plain() -> PreviewSettings {
    PreviewSettings::new(5, 10, 128, Sampling::Classic).unwrap()
}

fn steady(steadiness: u8) -> PreviewSettings {
    plain().with_temporal(TemporalFilter::new(steadiness).unwrap())
}

fn key_of(settings: PreviewSettings) -> TrackKey {
    TrackKey::new(settings, 5)
}

fn live(session: &Session) -> &Live {
    session.live.as_ref().unwrap()
}

fn live_mut(session: &mut Session) -> &mut Live {
    session.live.as_mut().unwrap()
}

fn stable_grids(session: &Session, settings: PreviewSettings) -> Vec<Arc<SampleGrid>> {
    live(session).track.grids(key_of(settings))
}

fn raw_grids(session: &mut Session) -> Vec<Arc<SampleGrid>> {
    live_mut(session)
        .frames
        .iter_mut()
        .map(|slot| slot.sampler.sample(5, Sampling::Classic).unwrap())
        .collect()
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

fn export_frame(
    session: &mut Session,
    generation: u64,
    frame: usize,
    settings: PreviewSettings,
    output: OutputKind,
) -> Vec<u8> {
    session
        .start_export_frame_as(g(generation), frame, settings, output)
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

fn gif_export(
    session: &mut Session,
    generation: u64,
    settings: PreviewSettings,
    budget: u64,
) -> Vec<u8> {
    session
        .start_export_frame_as(g(generation), 0, settings, OutputKind::Gif)
        .unwrap();
    let mut bytes = Vec::new();
    while session.stage().unwrap() != Stage::Ready {
        session.advance(g(generation), budget).unwrap();
        for chunk in session.drain_export(g(generation)).unwrap() {
            bytes.extend(chunk);
        }
    }
    for chunk in session.finish_export(g(generation)).unwrap() {
        bytes.extend(chunk);
    }
    bytes
}

fn changed_pixels(gif: &[u8]) -> (usize, u64) {
    let decoder = image::codecs::gif::GifDecoder::new(Cursor::new(gif)).unwrap();
    let frames = decoder.into_frames().collect_frames().unwrap();
    let mut changed = 0;
    for pair in frames.windows(2) {
        changed += pair[0]
            .buffer()
            .as_raw()
            .chunks_exact(4)
            .zip(pair[1].buffer().as_raw().chunks_exact(4))
            .filter(|(before, after)| before != after)
            .count();
    }
    (frames.len(), u64::try_from(changed).unwrap())
}

fn close(
    fresh: image_to_binary_processing::SampleCell,
    held: image_to_binary_processing::SampleCell,
) -> bool {
    fresh.luma().abs_diff(held.luma()) <= BAND
        && fresh
            .color()
            .iter()
            .zip(held.color())
            .all(|(new, old)| new.abs_diff(old) <= BAND)
}

fn build_all(session: &mut Session, settings: PreviewSettings) {
    let last = session.frame_count().unwrap() - 1;
    preview(session, 1, last, settings);
}

#[test]
fn frame_zero_of_the_track_is_the_raw_grid() {
    let mut session = flicker_session();
    let settings = steady(BAND);
    build_all(&mut session, settings);
    let raw = raw_grids(&mut session);
    let stable = stable_grids(&session, settings);
    assert_eq!(stable.len(), SHADES.len());
    assert_eq!(stable[0], raw[0]);
}

#[test]
fn cells_hold_inside_the_band_and_release_beyond_it() {
    let mut session = flicker_session();
    let settings = steady(BAND);
    build_all(&mut session, settings);
    let raw = raw_grids(&mut session);
    let stable = stable_grids(&session, settings);
    let (mut held, mut released) = (0, 0);
    for frame in 1..raw.len() {
        for index in 0..CELLS {
            let (x, y) = (
                u32::try_from(index % 4).unwrap(),
                u32::try_from(index / 4).unwrap(),
            );
            let fresh = raw[frame].cell(x, y).unwrap();
            let before = stable[frame - 1].cell(x, y).unwrap();
            let expected = if close(fresh, before) { before } else { fresh };
            assert_eq!(
                stable[frame].cell(x, y).unwrap(),
                expected,
                "{frame} {index}"
            );
            if close(fresh, before) && fresh != before {
                held += 1;
            }
            if !close(fresh, before) {
                released += 1;
            }
        }
    }
    assert!(held > 0, "the flicker must be held somewhere");
    assert!(released > 0, "the jump must release somewhere");
}

#[test]
fn a_middle_frame_first_gives_the_same_pixels_as_sequential_order() {
    let settings = steady(BAND);
    let mut sequential = flicker_session();
    let expected: Vec<Vec<u8>> = (0..SHADES.len())
        .map(|frame| {
            preview(
                &mut sequential,
                u64::try_from(frame).unwrap(),
                frame,
                settings,
            )
        })
        .collect();

    let mut wrapped = flicker_session();
    let order = [3, 4, 5, 0, 1, 2];
    let mut actual = vec![Vec::new(); SHADES.len()];
    for (generation, frame) in order.into_iter().enumerate() {
        actual[frame] = preview(
            &mut wrapped,
            u64::try_from(generation).unwrap(),
            frame,
            settings,
        );
    }
    assert_eq!(actual, expected);

    let mut png = flicker_session();
    let middle = export_frame(&mut png, 0, 3, settings, OutputKind::Png);
    let mut png_after = flicker_session();
    for frame in 0..=3 {
        preview(
            &mut png_after,
            u64::try_from(frame).unwrap(),
            frame,
            settings,
        );
    }
    assert_eq!(
        export_frame(&mut png_after, 9, 3, settings, OutputKind::Png),
        middle
    );
    let text = export_frame(&mut png, 1, 5, settings, OutputKind::Text);
    assert_eq!(
        export_frame(&mut png_after, 10, 5, settings, OutputKind::Text),
        text
    );
}

#[test]
fn the_track_reports_frame_progress_as_sampling() {
    let mut session = flicker_session();
    let settings = steady(BAND);
    let stage = session.start_preview_frame(g(0), 3, settings).unwrap();
    assert_eq!(stage, Stage::Sampling);
    assert_eq!(session.progress().unwrap(), (0, 6));
    session.advance(g(0), FRAME_READS).unwrap();
    assert_eq!(session.stage().unwrap(), Stage::Sampling);
    assert_eq!(session.progress().unwrap(), (1, 6));
    session.advance(g(0), FRAME_READS * 2).unwrap();
    assert_eq!(session.progress().unwrap(), (3, 6));
    assert_eq!(
        session.finish(g(0)).unwrap_err(),
        SessionError::JobIncomplete(JobKind::Preview)
    );
    session.advance(g(0), FRAME_READS).unwrap();
    assert_eq!(session.stage().unwrap(), Stage::Preview);
}

#[test]
fn a_cancelled_job_keeps_the_completed_frames_and_drops_the_partial_one() {
    let mut session = flicker_session();
    let settings = steady(BAND);
    session.start_preview_frame(g(0), 4, settings).unwrap();
    session.advance(g(0), FRAME_READS + 3).unwrap();
    assert_eq!(live(&session).track.completed(key_of(settings)), 1);
    assert!(live(&session).track.has_pending());
    session.cancel(g(0)).unwrap();
    assert!(!live(&session).track.has_pending());
    assert_eq!(
        session.advance(g(0), 1).unwrap_err(),
        SessionError::Contract(ContractError::Cancelled)
    );

    session.start_preview_frame(g(1), 4, settings).unwrap();
    assert_eq!(session.progress().unwrap(), (1, 6));
    while session.stage().unwrap() != Stage::Ready {
        session.advance(g(1), u64::MAX).unwrap();
    }
    let resumed = session.finish(g(1)).unwrap().take_pixels().unwrap();
    let mut fresh = flicker_session();
    assert_eq!(preview(&mut fresh, 0, 4, settings), resumed);
}

#[test]
fn a_superseded_job_restarts_only_its_in_flight_frame() {
    let mut session = flicker_session();
    let settings = steady(BAND);
    session.start_preview_frame(g(0), 3, settings).unwrap();
    session.advance(g(0), FRAME_READS + 5).unwrap();
    assert_eq!(live(&session).track.completed(key_of(settings)), 1);
    session.start_preview_frame(g(1), 3, settings).unwrap();
    assert_eq!(
        session.advance(g(0), 1).unwrap_err().code(),
        ErrorCode::StaleGeneration
    );
    assert_eq!(session.progress().unwrap(), (1, 6));
    session.advance(g(1), 2).unwrap();
    assert_eq!(live(&session).track.completed(key_of(settings)), 1);
    while session.stage().unwrap() != Stage::Ready {
        session.advance(g(1), 3).unwrap();
    }
    let resumed = session.finish(g(1)).unwrap().take_pixels().unwrap();
    let mut fresh = flicker_session();
    assert_eq!(preview(&mut fresh, 0, 3, settings), resumed);
}

#[test]
fn a_finished_track_serves_every_frame_without_sampling_again() {
    let mut session = flicker_session();
    let settings = steady(BAND);
    build_all(&mut session, settings);
    let stage = session.start_preview_frame(g(2), 2, settings).unwrap();
    assert_eq!(stage, Stage::Preview);
    let other_threshold = PreviewSettings::new(5, 10, 40, Sampling::Classic)
        .unwrap()
        .with_temporal(TemporalFilter::new(BAND).unwrap());
    let stage = session
        .start_preview_frame(g(3), 0, other_threshold)
        .unwrap();
    assert_eq!(stage, Stage::Preview);
    assert_eq!(
        live(&session).track.completed(key_of(settings)),
        SHADES.len()
    );
}

#[test]
fn a_key_change_replaces_the_track() {
    let mut session = flicker_session();
    let settings = steady(BAND);
    build_all(&mut session, settings);
    let stronger = steady(BAND + 2);
    assert_eq!(
        session.start_preview_frame(g(2), 1, stronger).unwrap(),
        Stage::Sampling
    );
    assert_eq!(session.progress().unwrap(), (0, 6));
    assert_eq!(
        live(&session).track.completed(key_of(settings)),
        SHADES.len()
    );
    session.advance(g(2), 1).unwrap();
    assert_eq!(live(&session).track.completed(key_of(settings)), 0);
    assert_eq!(live(&session).track.completed(key_of(stronger)), 0);
    while session.stage().unwrap() != Stage::Ready {
        session.advance(g(2), u64::MAX).unwrap();
    }
    assert_eq!(live(&session).track.completed(key_of(stronger)), 2);
}

#[test]
fn a_failed_start_keeps_the_track_and_the_current_job() {
    let mut session = flicker_session();
    let settings = steady(BAND);
    session.start_preview_frame(g(0), 2, settings).unwrap();
    session.advance(g(0), FRAME_READS).unwrap();
    assert_eq!(
        session
            .start_preview_frame(g(1), 99, steady(BAND + 1))
            .unwrap_err()
            .code(),
        ErrorCode::InvalidArgument
    );
    assert_eq!(live(&session).track.completed(key_of(settings)), 1);
    assert_eq!(session.progress().unwrap(), (1, 6));
}

#[test]
fn exceeding_the_byte_cap_fails_the_job_and_retains_nothing_past_it() {
    let mut session = flicker_session();
    let frame_bytes =
        u64::try_from(CELLS * std::mem::size_of::<image_to_binary_processing::SampleCell>())
            .unwrap();
    live_mut(&mut session)
        .track
        .set_limit_bytes(frame_bytes * 2 + frame_bytes - 1);
    let settings = steady(BAND);
    session.start_preview_frame(g(0), 4, settings).unwrap();
    let error = loop {
        match session.advance(g(0), u64::MAX) {
            Ok(_) => {}
            Err(error) => break error,
        }
    };
    assert_eq!(
        error,
        SessionError::Contract(ContractError::ResourceLimitExceeded)
    );
    assert_eq!(error.code(), ErrorCode::ResourceLimitExceeded);
    assert_eq!(live(&session).track.completed(key_of(settings)), 2);
    assert_eq!(live(&session).track.retained_bytes(), frame_bytes * 2);
    assert_eq!(session.stage().unwrap(), Stage::Failed);
}

#[test]
fn dispose_releases_the_track() {
    let mut session = flicker_session();
    build_all(&mut session, steady(BAND));
    session.dispose();
    assert_eq!(session.frame_count().unwrap_err(), SessionError::Disposed);
}

#[test]
fn a_gif_export_completes_the_track_first_and_is_deterministic() {
    let settings = steady(BAND);
    let mut session = flicker_session();
    let stage = session
        .start_export_frame_as(g(0), 0, settings, OutputKind::Gif)
        .unwrap();
    assert_eq!(stage, Stage::Sampling);
    assert_eq!(session.progress().unwrap(), (0, 6));
    assert!(session.drain_export(g(0)).unwrap().is_empty());
    assert_eq!(
        session.finish_export(g(0)).unwrap_err(),
        SessionError::JobIncomplete(JobKind::Export)
    );
    session.cancel(g(0)).unwrap();

    let first = gif_export(&mut session, 1, settings, u64::MAX);
    let again = gif_export(&mut session, 2, settings, 7);
    let mut other = flicker_session();
    let separate = gif_export(&mut other, 1, settings, 13);
    assert_eq!(first, again);
    assert_eq!(first, separate);
    let (frames, _) = changed_pixels(&first);
    assert_eq!(frames, SHADES.len());

    let identity = gif_export(&mut flicker_session(), 1, plain(), u64::MAX);
    let (identity_frames, identity_changed) = changed_pixels(&identity);
    let (_, steady_changed) = changed_pixels(&first);
    assert_eq!(identity_frames, frames);
    assert!(
        steady_changed < identity_changed,
        "{steady_changed} must be below {identity_changed}"
    );
}

#[test]
fn a_gif_export_after_the_track_is_complete_starts_encoding() {
    let settings = steady(BAND);
    let mut session = flicker_session();
    build_all(&mut session, settings);
    let stage = session
        .start_export_frame_as(g(2), 0, settings, OutputKind::Gif)
        .unwrap();
    assert_eq!(stage, Stage::Encoding);
}

fn session_with_pending_sampling(settings: PreviewSettings) -> Session {
    let mut session = flicker_session();
    session.start_preview_frame(g(0), 4, settings).unwrap();
    session.advance(g(0), FRAME_READS + 3).unwrap();
    assert_eq!(live(&session).track.completed(key_of(settings)), 1);
    assert!(live(&session).track.has_pending());
    session
}

#[test]
fn an_identity_start_drops_the_stale_sampling_task_and_keeps_completed_frames() {
    let settings = steady(BAND);
    let mut session = session_with_pending_sampling(settings);
    session.start_preview_frame(g(1), 0, plain()).unwrap();
    assert!(!live(&session).track.has_pending());
    assert_eq!(live(&session).track.completed(key_of(settings)), 1);
}

#[test]
fn an_original_preview_drops_the_stale_sampling_task() {
    let settings = steady(BAND);
    let mut session = session_with_pending_sampling(settings);
    session.start_original_preview_frame(g(1), 0).unwrap();
    assert!(!live(&session).track.has_pending());
    assert_eq!(live(&session).track.completed(key_of(settings)), 1);
}

#[test]
fn a_newer_tracking_job_keeps_the_pending_task_until_it_advances() {
    let settings = steady(BAND);
    let mut session = session_with_pending_sampling(settings);
    session.start_preview_frame(g(1), 4, settings).unwrap();
    assert!(live(&session).track.has_pending());
    session.advance(g(1), u64::MAX).unwrap();
    assert!(!live(&session).track.has_pending());
}

#[test]
fn the_identity_filter_and_stills_never_build_a_track() {
    let mut session = flicker_session();
    let identity = plain().with_temporal(TemporalFilter::identity());
    assert_eq!(identity, plain());
    assert_eq!(
        session.start_preview_frame(g(0), 3, identity).unwrap(),
        Stage::Sampling
    );
    assert_eq!(session.progress().unwrap().1, u64::try_from(CELLS).unwrap());
    session.advance(g(0), u64::MAX).unwrap();
    assert_eq!(live(&session).track.completed(key_of(steady(BAND))), 0);
    assert!(!live(&session).track.has_pending());

    let pixels = DecodedSource::from_rgba(
        Dimensions::new(WIDTH, HEIGHT).unwrap(),
        vec![200; usize::try_from(WIDTH * HEIGHT * 4).unwrap()],
        DecodeLimits::default(),
    )
    .unwrap();
    let mut still = Session::new(pixels).unwrap();
    assert_eq!(
        still.start_preview(g(0), steady(BAND)).unwrap(),
        Stage::Sampling
    );
    assert_eq!(still.progress().unwrap().1, u64::try_from(CELLS).unwrap());
    assert_eq!(live(&still).track.completed(key_of(steady(BAND))), 0);
}

#[test]
fn identity_and_filtered_frame_zero_render_the_same_pixels() {
    let mut identity = flicker_session();
    let mut filtered = flicker_session();
    assert_eq!(
        preview(&mut identity, 0, 0, plain()),
        preview(&mut filtered, 0, 0, steady(BAND))
    );
}

#[test]
fn average_sampling_with_a_small_budget_gives_the_same_pixels_in_any_start_order() {
    let settings = PreviewSettings::new(5, 10, 128, Sampling::Average)
        .unwrap()
        .with_mode(RenderMode::Ascii(Ramp::new(" .:-=+*#%@").unwrap()))
        .unwrap()
        .with_temporal(TemporalFilter::new(BAND).unwrap());
    let small_budget = |session: &mut Session, generation: u64, frame: usize| {
        session
            .start_preview_frame(g(generation), frame, settings)
            .unwrap();
        let mut advances = 0;
        while session.stage().unwrap() != Stage::Ready {
            session.advance(g(generation), 37).unwrap();
            advances += 1;
        }
        let pixels = session
            .finish(g(generation))
            .unwrap()
            .take_pixels()
            .unwrap();
        (pixels, advances)
    };
    let mut sequential = flicker_session();
    let expected: Vec<Vec<u8>> = (0..SHADES.len())
        .map(|frame| small_budget(&mut sequential, u64::try_from(frame).unwrap(), frame).0)
        .collect();
    let mut wrapped = flicker_session();
    let mut actual = vec![Vec::new(); SHADES.len()];
    for (generation, frame) in [4, 5, 0, 1, 2, 3].into_iter().enumerate() {
        let (pixels, advances) =
            small_budget(&mut wrapped, u64::try_from(generation).unwrap(), frame);
        assert!(advances > 1, "the budget splits the work");
        actual[frame] = pixels;
    }
    assert_eq!(actual, expected);
    let height = live(&wrapped).cell_height(settings).unwrap();
    assert_eq!(
        live(&wrapped)
            .track
            .completed(TrackKey::new(settings, height)),
        SHADES.len()
    );
}

fn smoothed(steadiness: u8, smoothing: u8) -> PreviewSettings {
    plain().with_temporal(
        TemporalFilter::new(steadiness)
            .unwrap()
            .with_smoothing(smoothing)
            .unwrap(),
    )
}

#[test]
fn smoothing_alone_builds_a_track_and_eases_every_cell_towards_the_sample() {
    let mut session = flicker_session();
    let settings = smoothed(0, 50);
    assert_ne!(settings, plain());
    assert_eq!(
        session.start_preview_frame(g(0), 5, settings).unwrap(),
        Stage::Sampling
    );
    assert_eq!(session.progress().unwrap(), (0, 6));
    while session.stage().unwrap() != Stage::Ready {
        session.advance(g(0), u64::MAX).unwrap();
    }
    let raw = raw_grids(&mut session);
    let stable = stable_grids(&session, settings);
    assert_eq!(stable.len(), SHADES.len());
    assert_eq!(stable[0], raw[0]);
    let mut eased = 0;
    for frame in 1..raw.len() {
        for index in 0..CELLS {
            let (x, y) = (
                u32::try_from(index % 4).unwrap(),
                u32::try_from(index / 4).unwrap(),
            );
            let before = stable[frame - 1].cell(x, y).unwrap().luma();
            let sample = raw[frame].cell(x, y).unwrap().luma();
            let now = stable[frame].cell(x, y).unwrap().luma();
            assert!(
                (before.min(sample)..=before.max(sample)).contains(&now),
                "{frame} {index}"
            );
            if before != sample {
                assert!(now.abs_diff(sample) < before.abs_diff(sample));
                eased += 1;
            }
        }
    }
    assert!(eased > 0);
}

#[test]
fn a_smoothing_change_replaces_the_track_and_identical_settings_share_it() {
    let mut session = flicker_session();
    let settings = smoothed(BAND, 30);
    build_all(&mut session, settings);
    assert_eq!(
        session
            .start_preview_frame(g(2), 1, smoothed(BAND, 30))
            .unwrap(),
        Stage::Preview
    );
    assert_eq!(
        session
            .start_preview_frame(g(3), 1, smoothed(BAND, 31))
            .unwrap(),
        Stage::Sampling
    );
    assert_eq!(session.progress().unwrap(), (0, 6));
}

#[test]
fn a_smoothed_gif_export_is_deterministic_and_budget_independent() {
    let settings = smoothed(BAND, 40);
    let first = gif_export(&mut flicker_session(), 1, settings, u64::MAX);
    let second = gif_export(&mut flicker_session(), 1, settings, 5);
    assert_eq!(first, second);
    assert_eq!(changed_pixels(&first).0, SHADES.len());
}

fn contour(steadiness: u8) -> PreviewSettings {
    PreviewSettings::new(5, 10, 128, Sampling::Average)
        .unwrap()
        .with_mode(RenderMode::Contour)
        .unwrap()
        .with_temporal(TemporalFilter::new(steadiness).unwrap())
}

fn step_session() -> Session {
    let mut output = Cursor::new(Vec::new());
    let mut encoder = GifEncoder::new(&mut output);
    let frames: Vec<Frame> = [[0_u8, 0, 255, 255], [4, 0, 250, 255], [0, 90, 255, 255]]
        .iter()
        .map(|columns| {
            let image = ImageBuffer::from_fn(WIDTH, HEIGHT, |x, _| {
                let shade = columns[usize::try_from(x / CELL_SIZE).unwrap()];
                Rgba([shade, shade, shade, 255])
            });
            Frame::from_parts(image, 0, 0, Delay::from_numer_denom_ms(100, 1))
        })
        .collect();
    encoder.encode_frames(frames).unwrap();
    drop(encoder);
    let animation = decode_animation(&output.into_inner(), DecodeLimits::default())
        .unwrap()
        .expect("multi-frame GIF");
    Session::new_animation(&animation).unwrap()
}

#[test]
fn contour_text_png_and_gif_come_from_the_same_stable_grid() {
    let settings = contour(BAND);
    let mut session = step_session();
    let text = export_frame(&mut session, 0, 1, settings, OutputKind::Text);
    assert_eq!(text, b" ||@\n", "frame 1 holds the stable first-frame step");

    let mut after = step_session();
    for frame in 0..=1 {
        preview(&mut after, u64::try_from(frame).unwrap(), frame, settings);
    }
    assert_eq!(
        export_frame(&mut after, 9, 1, settings, OutputKind::Text),
        text
    );
    assert_eq!(
        export_frame(&mut after, 10, 1, settings, OutputKind::Png),
        export_frame(&mut session, 1, 1, settings, OutputKind::Png)
    );
    let released =
        String::from_utf8(export_frame(&mut session, 2, 2, settings, OutputKind::Text)).unwrap();
    assert_eq!(released.lines().count(), 1);
    assert_ne!(released.as_bytes(), text, "the jump releases the held cell");

    let first = gif_export(&mut step_session(), 2, settings, u64::MAX);
    let second = gif_export(&mut step_session(), 3, settings, 5);
    assert_eq!(first, second);
    assert_eq!(changed_pixels(&first).0, 3);
}
