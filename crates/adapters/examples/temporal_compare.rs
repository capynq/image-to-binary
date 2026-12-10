//! Renders every sample GIF under each named variant with the real session export and measures
//! how much of the picture changes from frame to frame.
//!
//! Usage: `temporal_compare <input_dir> <output_dir> [variant_id ...]`.
//!
//! Per sample and variant it writes `<stem>/<variant>.gif`, the change heatmap
//! `<stem>/<variant>-changes.gif` and a `<stem>/<variant>.json` entry. The heatmap is written with
//! full frames, which are smaller than delta frames for its noise-like masks; the `heat delta` and
//! `heat full` columns print both sizes. `manifest.json` is rebuilt
//! from every entry on disk, so variants produced by earlier runs survive later runs that only
//! regenerate other variants. `before` is a frozen render from the Phase 9 engine: the harness
//! keeps its entry in the manifest order but refuses to render it, and a run without variant ids
//! renders every other variant.

use std::cell::RefCell;
use std::collections::BTreeSet;
use std::error::Error;
use std::fmt::Write as _;
use std::fs;
use std::io::{self, Cursor};
use std::path::{Path, PathBuf};
use std::rc::Rc;

use image::codecs::gif::GifDecoder;
use image::{AnimationDecoder, RgbaImage};
use image_to_binary_adapters::session::args::{
    preview_settings_styled, MotionArgs, StyleArgs, TextArg,
};
use image_to_binary_adapters::session::{
    EncodedPlan, LoopCount, OutputKind, PreviewSettings, Session, SessionError, Stage,
    DEFAULT_PIXEL_BUDGET, EXPORT_MAX_ENCODED_BYTES,
};
use image_to_binary_core::Generation;
use image_to_binary_export::{GifColors, GifExportPlan, GifFrames, GifRepeat};

const CHANGED_PIXEL: [u8; 4] = [0xff, 0x3b, 0x6b, 0xff];
const STEADY_PIXEL: [u8; 4] = [0x0b, 0x0b, 0x0f, 0xff];
const SAMPLE_ENTRY: &str = "sample.json";
const SOURCE_COPY: &str = "source.gif";

type Settings = fn() -> Result<PreviewSettings, SessionError>;

struct Variant {
    id: &'static str,
    label: &'static str,
    /// `None` marks a frozen render from an earlier engine that the current engine cannot reproduce.
    settings: Option<Settings>,
}

const VARIANTS: &[Variant] = &[
    Variant {
        id: "encoding",
        label: "New encoding",
        settings: Some(startup_demo_settings),
    },
    Variant {
        id: "before",
        label: "Before (Phase 9)",
        settings: None,
    },
    Variant {
        id: "steady",
        label: "Steady",
        settings: Some(|| startup_demo_with("classic", "binary", 12.0, 0.0)),
    },
    Variant {
        id: "smooth",
        label: "Steady + smoothing",
        settings: Some(|| startup_demo_with("classic", "binary", 12.0, 30.0)),
    },
    Variant {
        id: "contour",
        label: "Contour",
        settings: Some(|| startup_demo_with("average", "contour", 12.0, 0.0)),
    },
];

fn startup_demo_settings() -> Result<PreviewSettings, SessionError> {
    startup_demo_with("classic", "binary", 0.0, 0.0)
}

fn startup_demo_with(
    sampling: &str,
    mode: &str,
    steadiness: f64,
    smoothing: f64,
) -> Result<PreviewSettings, SessionError> {
    preview_settings_styled(
        5.0,
        14.0,
        128.0,
        Some(sampling),
        TextArg::Text(mode),
        TextArg::Text(" .:-=+*#%@"),
        StyleArgs {
            foreground: TextArg::Text("#00ff00"),
            background: TextArg::Text("#000000"),
            color_mode: TextArg::Text("source"),
            contrast: Some(0.0),
            invert: image_to_binary_adapters::session::args::BoolArg::Value(false),
        },
        MotionArgs {
            steadiness: Some(steadiness),
            smoothing: Some(smoothing),
        },
    )
}

struct Measured {
    bytes: usize,
    width: u32,
    height: u32,
    frames: usize,
    delays: Vec<u16>,
    shares: Vec<f64>,
    heatmap: Vec<Vec<u8>>,
}

#[derive(Default)]
struct SharedBuffer(Rc<RefCell<Vec<u8>>>);

impl io::Write for SharedBuffer {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.0.borrow_mut().extend_from_slice(bytes);
        Ok(bytes.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

fn main() -> Result<(), Box<dyn Error>> {
    let mut args = std::env::args().skip(1);
    let (Some(input), Some(output)) = (args.next(), args.next()) else {
        return Err("usage: temporal_compare <input_dir> <output_dir> [variant_id ...]".into());
    };
    let variants = select_variants(&args.collect::<Vec<_>>())?;
    let (input, output) = (PathBuf::from(input), PathBuf::from(output));
    fs::create_dir_all(&output)?;
    println!(
        "{:<16} {:<10} {:>10} {:>9} {:>11} {:>11}",
        "sample", "variant", "bytes", "change", "heat delta", "heat full"
    );
    for sample in sample_files(&input)? {
        run_sample(&sample, &output, &variants)?;
    }
    fs::write(output.join("manifest.json"), build_manifest(&output)?)?;
    Ok(())
}

/// Variants to render with their settings: every renderable variant without ids, else the named
/// ones. Fails on an unknown id or a frozen variant.
fn select_variants(ids: &[String]) -> Result<Vec<(&'static Variant, Settings)>, Box<dyn Error>> {
    if ids.is_empty() {
        return Ok(VARIANTS
            .iter()
            .filter_map(|variant| variant.settings.map(|settings| (variant, settings)))
            .collect());
    }
    ids.iter()
        .map(|id| {
            let variant = VARIANTS
                .iter()
                .find(|variant| variant.id == id)
                .ok_or_else(|| format!("unknown variant {id}"))?;
            let settings = variant.settings.ok_or_else(|| {
                format!("variant {id} is a frozen render from an earlier engine and cannot be regenerated")
            })?;
            Ok((variant, settings))
        })
        .collect()
}

fn sample_files(input: &Path) -> Result<Vec<PathBuf>, Box<dyn Error>> {
    let mut files = Vec::new();
    for entry in fs::read_dir(input)? {
        let path = entry?.path();
        let is_gif = path
            .extension()
            .is_some_and(|extension| extension.eq_ignore_ascii_case("gif"));
        if is_gif {
            files.push(path);
        }
    }
    files.sort();
    Ok(files)
}

fn run_sample(
    sample: &Path,
    output: &Path,
    variants: &[(&Variant, Settings)],
) -> Result<(), Box<dyn Error>> {
    let stem = sample
        .file_stem()
        .and_then(|stem| stem.to_str())
        .ok_or("sample file name is not UTF-8")?;
    let encoded = fs::read(sample)?;
    let dir = output.join(stem);
    fs::create_dir_all(&dir)?;
    fs::write(dir.join(SOURCE_COPY), &encoded)?;
    let source = decode_frames(&encoded)?;
    let first = source.first().ok_or("sample has no frames")?;
    fs::write(
        dir.join(SAMPLE_ENTRY),
        format!(
            r#""id":{},"file":{},"width":{},"height":{},"frames":{},"bytes":{}"#,
            json_string(stem),
            json_string(&format!("{stem}/{SOURCE_COPY}")),
            first.0.width(),
            first.0.height(),
            source.len(),
            encoded.len(),
        ),
    )?;
    for &(variant, settings) in variants {
        let exported = export_variant(&encoded, settings)?;
        let measured = measure(&exported)?;
        fs::write(dir.join(format!("{}.gif", variant.id)), &exported)?;
        let repeat = loop_of(&encoded)?;
        let heatmap_changed = encode_heatmap(&measured, repeat, GifFrames::Changed)?.len();
        let heatmap = encode_heatmap(&measured, repeat, GifFrames::Full)?;
        fs::write(dir.join(format!("{}-changes.gif", variant.id)), &heatmap)?;
        fs::write(
            dir.join(format!("{}.json", variant.id)),
            variant_entry(stem, variant, &measured),
        )?;
        println!(
            "{:<16} {:<10} {:>10} {:>8.2}% {:>11} {:>11}",
            stem,
            variant.id,
            measured.bytes,
            mean(&measured.shares) * 100.0,
            heatmap_changed,
            heatmap.len()
        );
    }
    Ok(())
}

fn loop_of(encoded: &[u8]) -> Result<GifRepeat, Box<dyn Error>> {
    let session = EncodedPlan::decode_animated_session(encoded.to_vec())?;
    Ok(match session.loop_count()? {
        LoopCount::Infinite => GifRepeat::Infinite,
        LoopCount::Finite(times) => GifRepeat::Finite(times),
    })
}

fn export_variant(encoded: &[u8], settings: Settings) -> Result<Vec<u8>, Box<dyn Error>> {
    let mut session = EncodedPlan::decode_animated_session(encoded.to_vec())?;
    let generation = Generation::new(1);
    session.start_export_as(generation, settings()?, OutputKind::Gif)?;
    let mut bytes = Vec::new();
    drain_into(&mut session, generation, &mut bytes, false)?;
    while session.stage()? != Stage::Ready {
        session.advance(generation, DEFAULT_PIXEL_BUDGET)?;
        drain_into(&mut session, generation, &mut bytes, false)?;
    }
    drain_into(&mut session, generation, &mut bytes, true)?;
    Ok(bytes)
}

fn drain_into(
    session: &mut Session,
    generation: Generation,
    bytes: &mut Vec<u8>,
    last: bool,
) -> Result<(), SessionError> {
    let chunks = if last {
        session.finish_export(generation)?
    } else {
        session.drain_export(generation)?
    };
    for chunk in chunks {
        bytes.extend_from_slice(&chunk);
    }
    Ok(())
}

fn decode_frames(bytes: &[u8]) -> Result<Vec<(RgbaImage, u16)>, Box<dyn Error>> {
    let frames = GifDecoder::new(Cursor::new(bytes))?
        .into_frames()
        .collect_frames()?;
    Ok(frames
        .into_iter()
        .map(|frame| {
            let (numerator, denominator) = frame.delay().numer_denom_ms();
            let centiseconds = (numerator / denominator.max(1)) / 10;
            (
                frame.into_buffer(),
                u16::try_from(centiseconds).unwrap_or(u16::MAX),
            )
        })
        .collect())
}

fn measure(exported: &[u8]) -> Result<Measured, Box<dyn Error>> {
    let frames = decode_frames(exported)?;
    let first = frames.first().ok_or("export has no frames")?;
    let (width, height) = (first.0.width(), first.0.height());
    let mut shares = vec![0.0];
    let mut heatmap = vec![uniform_frame(width, height)];
    for pair in frames.windows(2) {
        let (share, mask) = compare(&pair[0].0, &pair[1].0);
        shares.push(share);
        heatmap.push(mask);
    }
    Ok(Measured {
        bytes: exported.len(),
        width,
        height,
        frames: frames.len(),
        delays: frames.iter().map(|frame| frame.1).collect(),
        shares,
        heatmap,
    })
}

fn uniform_frame(width: u32, height: u32) -> Vec<u8> {
    let pixels = usize::try_from(u64::from(width) * u64::from(height)).unwrap_or(0);
    STEADY_PIXEL.repeat(pixels)
}

fn compare(previous: &RgbaImage, current: &RgbaImage) -> (f64, Vec<u8>) {
    let mut mask = Vec::with_capacity(current.as_raw().len());
    let mut changed = 0_u64;
    for (before, after) in previous
        .as_raw()
        .chunks_exact(4)
        .zip(current.as_raw().chunks_exact(4))
    {
        if before == after {
            mask.extend_from_slice(&STEADY_PIXEL);
        } else {
            changed += 1;
            mask.extend_from_slice(&CHANGED_PIXEL);
        }
    }
    let pixels = u64::from(current.width()) * u64::from(current.height());
    (ratio(changed, pixels), mask)
}

#[allow(clippy::cast_precision_loss)]
fn ratio(part: u64, whole: u64) -> f64 {
    if whole == 0 {
        0.0
    } else {
        part as f64 / whole as f64
    }
}

fn mean(shares: &[f64]) -> f64 {
    let later = shares.get(1..).unwrap_or_default();
    if later.is_empty() {
        0.0
    } else {
        #[allow(clippy::cast_precision_loss)]
        let count = later.len() as f64;
        later.iter().sum::<f64>() / count
    }
}

fn encode_heatmap(
    measured: &Measured,
    repeat: GifRepeat,
    frames: GifFrames,
) -> Result<Vec<u8>, Box<dyn Error>> {
    let plan = GifExportPlan::new(
        measured.width,
        measured.height,
        EXPORT_MAX_ENCODED_BYTES,
        repeat,
        GifColors::Monochrome {
            background: [STEADY_PIXEL[0], STEADY_PIXEL[1], STEADY_PIXEL[2]],
            foreground: [CHANGED_PIXEL[0], CHANGED_PIXEL[1], CHANGED_PIXEL[2]],
        },
    )?
    .with_frames(frames);
    let sink = SharedBuffer::default();
    let written = Rc::clone(&sink.0);
    let mut encoder = plan.stream_encoder(sink)?;
    for (frame, delay) in measured.heatmap.iter().zip(&measured.delays) {
        encoder.write_frame(&mut frame.clone(), *delay)?;
    }
    encoder.finish()?;
    let bytes = written.take();
    Ok(bytes)
}

fn variant_entry(stem: &str, variant: &Variant, measured: &Measured) -> String {
    let shares = measured
        .shares
        .iter()
        .map(|share| format!("{share:.4}"))
        .collect::<Vec<_>>()
        .join(",");
    format!(
        r#"{{"id":{},"label":{},"file":{},"heatmap":{},"bytes":{},"width":{},"height":{},"frames":{},"meanChange":{:.4},"perFrameChange":[{shares}]}}"#,
        json_string(variant.id),
        json_string(variant.label),
        json_string(&format!("{stem}/{}.gif", variant.id)),
        json_string(&format!("{stem}/{}-changes.gif", variant.id)),
        measured.bytes,
        measured.width,
        measured.height,
        measured.frames,
        mean(&measured.shares),
    )
}

fn json_string(text: &str) -> String {
    let mut out = String::with_capacity(text.len() + 2);
    out.push('"');
    for character in text.chars() {
        match character {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            control if control.is_control() => {
                let _ = write!(out, "\\u{:04x}", u32::from(control));
            }
            other => out.push(other),
        }
    }
    out.push('"');
    out
}

fn build_manifest(output: &Path) -> Result<String, Box<dyn Error>> {
    let mut sample_dirs = Vec::new();
    for entry in fs::read_dir(output)? {
        let path = entry?.path();
        if path.join(SAMPLE_ENTRY).is_file() {
            sample_dirs.push(path);
        }
    }
    sample_dirs.sort();
    let samples = sample_dirs
        .iter()
        .map(|dir| sample_object(dir))
        .collect::<Result<Vec<_>, _>>()?;
    Ok(format!("{{\"samples\":[{}]}}\n", samples.join(",")))
}

fn sample_object(dir: &Path) -> Result<String, Box<dyn Error>> {
    let header = fs::read_to_string(dir.join(SAMPLE_ENTRY))?;
    let entries = variant_entries(dir)?;
    Ok(format!(
        r#"{{{header},"variants":[{}]}}"#,
        entries.join(",")
    ))
}

fn variant_entries(dir: &Path) -> Result<Vec<String>, Box<dyn Error>> {
    let mut stored = BTreeSet::new();
    for entry in fs::read_dir(dir)? {
        let path = entry?.path();
        let name = path.file_name().and_then(|name| name.to_str());
        if let Some(id) = name
            .and_then(|name| name.strip_suffix(".json"))
            .filter(|_| name != Some(SAMPLE_ENTRY))
        {
            stored.insert(id.to_owned());
        }
    }
    let known = VARIANTS
        .iter()
        .map(|variant| variant.id.to_owned())
        .filter(|id| stored.contains(id));
    let unknown = stored
        .iter()
        .filter(|id| VARIANTS.iter().all(|variant| variant.id != id.as_str()))
        .cloned();
    known
        .chain(unknown)
        .map(|id| Ok(fs::read_to_string(dir.join(format!("{id}.json")))?))
        .collect()
}
