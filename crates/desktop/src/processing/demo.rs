//! The built-in demo picture. The browser fetches `frontend/public/demo/great-wave.png` and the
//! shell embeds the same file, and both decode it with the same Rust decoder, so Load demo yields
//! identical RGBA8 in either shell. One FNV-1a hash of the encoded bytes, asserted here and in
//! `frontend/src/processing/demoPicture.test.ts`, ties both shells to one file.

/// Name the import reports, as if the file had been opened; the browser shell uses the same name.
pub(crate) const DEMO_NAME: &str = "great-wave.png";

/// The encoded demo picture: a 720 × 480 PNG with no ancillary chunks.
pub(crate) const DEMO_PNG: &[u8] =
    include_bytes!("../../../../frontend/public/demo/great-wave.png");

#[cfg(test)]
mod tests {
    use super::*;

    /// FNV-1a 64 of the encoded file, recorded in `frontend/src/processing/demoPicture.test.ts`
    /// under the same constant.
    const SHARED_FNV1A64: u64 = 0x58d3_5692_279b_e682;

    fn fnv1a64(bytes: &[u8]) -> u64 {
        bytes.iter().fold(0xcbf2_9ce4_8422_2325_u64, |hash, byte| {
            (hash ^ u64::from(*byte)).wrapping_mul(0x0000_0100_0000_01b3)
        })
    }

    fn chunk_types(png: &[u8]) -> Vec<[u8; 4]> {
        let mut types = Vec::new();
        let mut offset = 8_usize;
        while offset + 12 <= png.len() {
            let length = u32::from_be_bytes([
                png[offset],
                png[offset + 1],
                png[offset + 2],
                png[offset + 3],
            ]);
            types.push([
                png[offset + 4],
                png[offset + 5],
                png[offset + 6],
                png[offset + 7],
            ]);
            offset += 12 + usize::try_from(length).unwrap();
        }
        types
    }

    #[test]
    fn the_embedded_picture_is_the_file_the_browser_serves() {
        assert_eq!(DEMO_PNG.len(), 732_836);
        assert_eq!(fnv1a64(DEMO_PNG), SHARED_FNV1A64);
    }

    #[test]
    fn the_picture_is_a_plain_png_without_ancillary_chunks() {
        assert_eq!(&DEMO_PNG[..8], b"\x89PNG\r\n\x1a\n");
        assert_eq!(
            u32::from_be_bytes(DEMO_PNG[16..20].try_into().unwrap()),
            720
        );
        assert_eq!(
            u32::from_be_bytes(DEMO_PNG[20..24].try_into().unwrap()),
            480
        );
        let types = chunk_types(DEMO_PNG);
        assert_eq!(types.first(), Some(b"IHDR"));
        assert_eq!(types.last(), Some(b"IEND"));
        assert!(types
            .iter()
            .all(|kind| [b"IHDR", b"IDAT", b"IEND"].contains(&kind)));
    }
}
