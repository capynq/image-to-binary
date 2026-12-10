//! Drift guard for the studio's Font size crop zone. The browser copy in
//! `frontend/src/glyphCrop.constants.ts` lists, for each font size, the smallest Classic binary
//! cell size whose tile visibly crops neither `0` nor `1`: a glyph counts as cropped once the tile
//! drops at least [`VISIBLE_CROP_PERCENT`] percent of its inked pixels. These tests recompute that
//! table with the renderer's own glyph masks, tile geometry and `glyph_alpha` placement, so a
//! change to the font, its rasterization or the placement fails here until the browser table
//! follows.

use image_to_binary_core::{
    RenderMode, Sampling, MAX_CELL_SIZE, MAX_FONT_SIZE, MIN_CELL_SIZE, MIN_FONT_SIZE,
};

use super::{glyph_alpha, RenderOptions, Renderer};

const CROP_TABLE_TS: &str = include_str!("../../../../frontend/src/glyphCrop.constants.ts");
const TABLE_NAME: &str = "CLASSIC_FIT_CELL_SIZE";
const CLASSIC_GLYPHS: [char; 2] = ['0', '1'];
/// Share of a glyph's inked pixels (alpha above 0) that the tile must drop before the crop counts
/// as visible. Smaller losses, such as one antialiased edge row, are not marked as cropped.
const VISIBLE_CROP_PERCENT: usize = 10;

/// True when the Classic tile of `cell_size` drops at least [`VISIBLE_CROP_PERCENT`] percent of the
/// inked pixels of `glyph` at `font_size`. `glyph_alpha` maps each tile pixel to at most one mask
/// pixel, so the dropped pixels are the mask's inked count minus the inked pixels the tile draws.
fn crops(renderer: &mut Renderer, glyph: char, font_size: u8, cell_size: u8) -> bool {
    let options = RenderOptions {
        cell_size,
        font_size,
        sampling: Sampling::Classic,
        mode: RenderMode::Binary,
        ..RenderOptions::default()
    };
    let tile = renderer.tile_geometry(options).unwrap();
    let mask = renderer
        .atlas
        .get(&renderer.font, glyph, f32::from(font_size))
        .unwrap();
    let inked = mask.bitmap.iter().filter(|alpha| **alpha > 0).count();
    let mut drawn = 0_usize;
    for y in 0..tile.height {
        for x in 0..tile.width {
            if glyph_alpha(&mask, tile, x, y).unwrap() > 0 {
                drawn += 1;
            }
        }
    }
    let dropped = inked.checked_sub(drawn).unwrap();
    dropped.checked_mul(100).unwrap() >= inked.checked_mul(VISIBLE_CROP_PERCENT).unwrap()
        && dropped > 0
}

fn classic_crops(renderer: &mut Renderer, font_size: u8, cell_size: u8) -> bool {
    CLASSIC_GLYPHS
        .iter()
        .any(|glyph| crops(renderer, *glyph, font_size, cell_size))
}

/// The engine's table: each font size with the smallest cell size that does not visibly crop, or
/// `None`.
fn engine_table(renderer: &mut Renderer) -> Vec<(u8, Option<u8>)> {
    (MIN_FONT_SIZE..=MAX_FONT_SIZE)
        .map(|font_size| {
            let fit = (MIN_CELL_SIZE..=MAX_CELL_SIZE)
                .find(|cell_size| !classic_crops(renderer, font_size, *cell_size));
            (font_size, fit)
        })
        .collect()
}

/// Parses the `{ fontSize: cellSize, … }` object of the one `export const NAME` declaration in
/// `source`, in source order. Only integer keys and integer or `null` values are accepted, and the
/// object may span any number of lines.
fn ts_table(source: &str, name: &str) -> Vec<(u8, Option<u8>)> {
    let declaration = format!("export const {name}");
    let mut found = source.match_indices(declaration.as_str());
    let (start, _) = found
        .next()
        .unwrap_or_else(|| panic!("{name} is not declared in the browser source"));
    assert!(found.next().is_none(), "{name} is declared more than once");
    let rest = &source[start..];
    let open = rest
        .find('{')
        .unwrap_or_else(|| panic!("{name} has no object literal"));
    let close = rest[open..]
        .find('}')
        .unwrap_or_else(|| panic!("{name} object literal is not closed"));
    rest[open + 1..open + close]
        .split(',')
        .map(str::trim)
        .filter(|entry| !entry.is_empty())
        .map(|entry| {
            let (key, value) = entry
                .split_once(':')
                .unwrap_or_else(|| panic!("{name} entry `{entry}` is not `key: value`"));
            let font_size = key
                .trim()
                .parse::<u8>()
                .unwrap_or_else(|_| panic!("{name} key `{key}` is not a font size"));
            let cell_size = match value.trim() {
                "null" => None,
                number => Some(
                    number
                        .parse::<u8>()
                        .unwrap_or_else(|_| panic!("{name} value `{number}` is not a cell size")),
                ),
            };
            (font_size, cell_size)
        })
        .collect()
}

#[test]
fn the_browser_crop_table_matches_the_engine() {
    let mut renderer = Renderer::new().unwrap();
    assert_eq!(
        ts_table(CROP_TABLE_TS, TABLE_NAME),
        engine_table(&mut renderer)
    );
}

/// The studio hatches one zone from the first cropping font size to the end of the track, so a
/// font size crops exactly in the cells below its entry and the entries never decrease.
#[test]
fn classic_cropping_is_monotone_in_cell_and_font_size() {
    let mut renderer = Renderer::new().unwrap();
    let table = engine_table(&mut renderer);
    for (font_size, fit) in &table {
        for cell_size in MIN_CELL_SIZE..=MAX_CELL_SIZE {
            let expected = fit.is_none_or(|smallest| cell_size < smallest);
            assert_eq!(
                classic_crops(&mut renderer, *font_size, cell_size),
                expected,
                "font {font_size}, cell {cell_size}"
            );
        }
    }
    for pair in table.windows(2) {
        if let [(smaller, before), (larger, after)] = pair {
            let ordered = match (before, after) {
                (Some(before), Some(after)) => before <= after,
                (None, Some(_)) => false,
                (_, None) => true,
            };
            assert!(ordered, "font {smaller} needs more room than font {larger}");
        }
    }
}

#[test]
fn the_crop_table_parser_reads_the_declared_form() {
    let source = "/** doc */\nexport const T: X = Object.freeze({\n  8: 7,\n  9: null,\n})\n";
    assert_eq!(ts_table(source, "T"), vec![(8, Some(7)), (9, None)]);
    assert_eq!(
        ts_table("export const T = Object.freeze({ 8: 7, 9: 8 })", "T"),
        vec![(8, Some(7)), (9, Some(8))]
    );
}
