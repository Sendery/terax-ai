//! The terminal stream a desktop peer replicates (`docs/remote-peers.md`):
//! a body of typed records, each a `u8` type, a `u32` little-endian length
//! and that many payload bytes. Shared by the host, which encodes them, and
//! the client, which decodes them; neither side needs the engine for it.

use serde::{Deserialize, Serialize};

pub const SNAPSHOT: u8 = 1;
pub const OUTPUT: u8 = 2;
pub const RESIZE: u8 = 3;
pub const EXIT: u8 = 4;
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

/// Every record of `body` in order. Unknown record types are skipped, so a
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
