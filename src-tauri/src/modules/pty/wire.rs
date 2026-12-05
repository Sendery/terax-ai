//! The terminal stream a desktop peer replicates (`docs/remote-peers.md`):
//! a body of typed records, each a `u8` type, a `u32` little-endian length
//! and that many payload bytes. Shared by the host, which encodes them, and
//! the client, which decodes them; neither side needs the engine for it.

use serde::{Deserialize, Serialize};

pub const SNAPSHOT: u8 = 1;
pub const OUTPUT: u8 = 2;
pub const RESIZE: u8 = 3;
pub const EXIT: u8 = 4;
/// Raw deflate of a run of the other records, sent only to a client that
/// asked for it (`?enc=deflate`). Offsets count the records inside.
pub const DEFLATE: u8 = 5;
/// Bodies smaller than this go as they are: deflate would barely pay.
pub const MIN_DEFLATE_BYTES: usize = 1024;
/// Largest body a deflate record may expand to.
pub const MAX_INFLATED_BYTES: usize = 128 * 1024 * 1024;
/// Type byte and length.
pub const HEADER_BYTES: usize = 5;
/// Longest record a decoder accepts; a snapshot with a long history is the
/// largest one.
pub const MAX_RECORD_BYTES: usize = 48 * 1024 * 1024;

/// The JSON line that opens a snapshot record, before `\n` and the VT bytes.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct SnapshotHeader {
    pub cols: u16,
    pub rows: u16,
    /// Stream offset the snapshot stands for: the records after it continue
    /// from here.
    pub offset: u64,
    /// The alternate screen was active; only it was serialized.
    pub alt: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Size {
    pub cols: u16,
    pub rows: u16,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Exit {
    pub code: Option<i32>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum Record<'a> {
    Snapshot { header: SnapshotHeader, vt: &'a [u8] },
    Output(&'a [u8]),
    Resize(Size),
    Exit(Exit),
}

pub fn encode(kind: u8, payload: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(HEADER_BYTES + payload.len());
    out.push(kind);
    out.extend_from_slice(&(payload.len() as u32).to_le_bytes());
    out.extend_from_slice(payload);
    out
}

pub fn encode_snapshot(header: &SnapshotHeader, vt: &[u8]) -> Vec<u8> {
    let mut payload = serde_json::to_vec(header).unwrap_or_default();
    payload.push(b'\n');
    payload.extend_from_slice(vt);
    encode(SNAPSHOT, &payload)
}

pub fn encode_resize(cols: u16, rows: u16) -> Vec<u8> {
    encode(RESIZE, &serde_json::to_vec(&Size { cols, rows }).unwrap_or_default())
}

pub fn encode_exit(code: Option<i32>) -> Vec<u8> {
    encode(EXIT, &serde_json::to_vec(&Exit { code }).unwrap_or_default())
}

/// `body` as one deflate record, when that is smaller.
pub fn deflate(body: &[u8]) -> Option<Vec<u8>> {
    use std::io::Write;
    if body.len() < MIN_DEFLATE_BYTES {
        return None;
    }
    let mut encoder =
        flate2::write::DeflateEncoder::new(Vec::with_capacity(body.len() / 4), flate2::Compression::fast());
    encoder.write_all(body).ok()?;
    let packed = encoder.finish().ok()?;
    (packed.len() + HEADER_BYTES < body.len()).then(|| encode(DEFLATE, &packed))
}

/// `body` with every deflate record replaced by the records it holds.
pub fn inflate(body: &[u8]) -> Result<std::borrow::Cow<'_, [u8]>, String> {
    use std::io::Read;
    let mut out: Option<Vec<u8>> = None;
    let mut rest = body;
    while !rest.is_empty() {
        if rest.len() < HEADER_BYTES {
            return Err("a record header is truncated".into());
        }
        let kind = rest[0];
        let length = u32::from_le_bytes([rest[1], rest[2], rest[3], rest[4]]) as usize;
        if length > MAX_RECORD_BYTES || length > rest.len() - HEADER_BYTES {
            return Err("a record is truncated or too large".into());
        }
        let record = &rest[..HEADER_BYTES + length];
        rest = &rest[HEADER_BYTES + length..];
        if kind != DEFLATE {
            if let Some(out) = out.as_mut() {
                out.extend_from_slice(record);
            }
            continue;
        }
        let done = body.len() - rest.len() - record.len();
        let out = out.get_or_insert_with(|| body[..done].to_vec());
        let limit = (MAX_INFLATED_BYTES.saturating_sub(out.len()) + 1) as u64;
        let before = out.len();
        flate2::read::DeflateDecoder::new(&record[HEADER_BYTES..])
            .take(limit)
            .read_to_end(out)
            .map_err(|_| "a deflate record is invalid")?;
        if out.len() > MAX_INFLATED_BYTES {
            return Err("a deflate record expands too far".into());
        }
        if decode_kinds(&out[before..])?.contains(&DEFLATE) {
            return Err("a deflate record nests another".into());
        }
    }
    Ok(out.map_or(std::borrow::Cow::Borrowed(body), std::borrow::Cow::Owned))
}

fn decode_kinds(body: &[u8]) -> Result<Vec<u8>, String> {
    let mut kinds = Vec::new();
    let mut rest = body;
    while !rest.is_empty() {
        if rest.len() < HEADER_BYTES {
            return Err("a record header is truncated".into());
        }
        let length = u32::from_le_bytes([rest[1], rest[2], rest[3], rest[4]]) as usize;
        if length > rest.len() - HEADER_BYTES {
            return Err("a record is truncated".into());
        }
        kinds.push(rest[0]);
        rest = &rest[HEADER_BYTES + length..];
    }
    Ok(kinds)
}

/// Every record of `body` in order, after `inflate`. Unknown record types are skipped, so a
/// newer host can add one without breaking an older client.
pub fn decode(body: &[u8]) -> Result<Vec<Record<'_>>, String> {
    let mut records = Vec::new();
    let mut rest = body;
    while !rest.is_empty() {
        if rest.len() < HEADER_BYTES {
            return Err("a record header is truncated".into());
        }
        let kind = rest[0];
        let length = u32::from_le_bytes([rest[1], rest[2], rest[3], rest[4]]) as usize;
        if length > MAX_RECORD_BYTES {
            return Err("a record is too large".into());
        }
        rest = &rest[HEADER_BYTES..];
        if length > rest.len() {
            return Err("a record is truncated".into());
        }
        let payload = &rest[..length];
        rest = &rest[length..];
        let record = match kind {
            SNAPSHOT => {
                let split = payload
                    .iter()
                    .position(|byte| *byte == b'\n')
                    .ok_or("a snapshot has no header line")?;
                let header: SnapshotHeader = serde_json::from_slice(&payload[..split])
                    .map_err(|_| "a snapshot header is invalid")?;
                Record::Snapshot {
                    header,
                    vt: &payload[split + 1..],
                }
            }
            OUTPUT => Record::Output(payload),
            RESIZE => Record::Resize(
                serde_json::from_slice(payload).map_err(|_| "a resize record is invalid")?,
            ),
            EXIT => Record::Exit(
                serde_json::from_slice(payload).map_err(|_| "an exit record is invalid")?,
            ),
            _ => continue,
        };
        records.push(record);
    }
    Ok(records)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn records_round_trip_in_order() {
        let header = SnapshotHeader {
            cols: 80,
            rows: 24,
            offset: 7,
            alt: true,
        };
        let mut body = encode_snapshot(&header, b"\x1b[?1049hhi\nthere");
        body.extend(encode(OUTPUT, b"\x1b[31mred"));
        body.extend(encode_resize(100, 30));
        body.extend(encode(OUTPUT, b""));
        body.extend(encode_exit(Some(3)));
        body.extend(encode_exit(None));
        assert_eq!(
            decode(&body).unwrap(),
            vec![
                Record::Snapshot {
                    header,
                    vt: b"\x1b[?1049hhi\nthere",
                },
                Record::Output(b"\x1b[31mred"),
                Record::Resize(Size {
                    cols: 100,
                    rows: 30
                }),
                Record::Output(b""),
                Record::Exit(Exit { code: Some(3) }),
                Record::Exit(Exit { code: None }),
            ]
        );
    }

    #[test]
    fn the_length_is_little_endian_after_the_type() {
        assert_eq!(encode(OUTPUT, b"ab"), vec![2, 2, 0, 0, 0, b'a', b'b']);
    }

    #[test]
    fn unknown_records_are_skipped() {
        let mut body = encode(9, b"future");
        body.extend(encode(OUTPUT, b"x"));
        assert_eq!(decode(&body).unwrap(), vec![Record::Output(b"x")]);
    }

    #[test]
    fn a_deflated_body_inflates_to_the_same_records() {
        let mut body = encode_snapshot(
            &SnapshotHeader {
                cols: 80,
                rows: 24,
                offset: 3,
                alt: false,
            },
            "line of history\r\n".repeat(500).as_bytes(),
        );
        body.extend(encode(OUTPUT, b"tail"));
        let packed = deflate(&body).expect("text deflates");
        assert!(packed.len() * 10 < body.len());
        assert_eq!(packed[0], DEFLATE);
        assert_eq!(inflate(&packed).unwrap().as_ref(), body.as_slice());
        // A deflate record between plain ones keeps the order.
        let mut mixed = encode(OUTPUT, b"head");
        mixed.extend(&packed);
        mixed.extend(encode(OUTPUT, b"after"));
        let expanded = inflate(&mixed).unwrap();
        let records = decode(&expanded).unwrap();
        assert_eq!(records.first(), Some(&Record::Output(b"head")));
        assert_eq!(records.last(), Some(&Record::Output(b"after")));
        assert_eq!(records.len(), 4);
    }

    #[test]
    fn deflate_skips_what_does_not_pay_and_plain_bodies_pass_through() {
        assert_eq!(deflate(&encode(OUTPUT, b"short")), None);
        let mut seed = 0x9e37_79b9_7f4a_7c15_u64;
        let random: Vec<u8> = (0..4096)
            .map(|_| {
                seed ^= seed << 13;
                seed ^= seed >> 7;
                seed ^= seed << 17;
                (seed >> 24) as u8
            })
            .collect();
        assert_eq!(deflate(&encode(OUTPUT, &random)), None);
        let plain = encode(OUTPUT, b"x");
        assert!(matches!(inflate(&plain).unwrap(), std::borrow::Cow::Borrowed(_)));
    }

    #[test]
    fn broken_or_nested_deflate_records_are_refused() {
        assert!(inflate(&encode(DEFLATE, b"not deflate at all")).is_err());
        let inner = deflate(&encode(OUTPUT, &vec![b'a'; 4096])).unwrap();
        let mut outer =
            flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::fast());
        std::io::Write::write_all(&mut outer, &inner).unwrap();
        let nested = encode(DEFLATE, &outer.finish().unwrap());
        assert!(inflate(&nested).is_err());
    }

    #[test]
    fn broken_bodies_are_refused() {
        let whole = encode(OUTPUT, b"abc");
        assert!(decode(&whole[..3]).is_err());
        assert!(decode(&whole[..whole.len() - 1]).is_err());
        assert!(decode(&encode(SNAPSHOT, b"no header line")).is_err());
        assert!(decode(&encode(SNAPSHOT, b"{\"cols\":1}\nvt")).is_err());
        assert!(decode(&encode(RESIZE, b"{}")).is_err());
        let mut huge = vec![OUTPUT];
        huge.extend_from_slice(&u32::MAX.to_le_bytes());
        assert!(decode(&huge).is_err());
        assert_eq!(decode(&[]).unwrap(), vec![]);
    }
}
