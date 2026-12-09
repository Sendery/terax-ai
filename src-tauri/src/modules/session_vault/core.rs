//! Pure rules of the session vault: the file envelope, its checksum, and which
//! generations to keep. Nothing here touches the disk.

use serde_json::{Map, Value};
use sha2::{Digest, Sha256};

pub const FORMAT: &str = "terax-session";
/// Version of the envelope. A file with a higher one was written by a newer
/// Terax and is kept, never read as if it were ours.
pub const VERSION: u64 = 1;

/// Newest generations kept whatever their tag.
pub const RECENT_KEEP: usize = 5;
/// One generation per calendar day (UTC) for this many days.
pub const DAILY_KEEP: usize = 7;
/// Snapshots taken as a launch read the state, before anything rewrote it.
pub const LAUNCH_KEEP: usize = 3;
/// Snapshots taken just before an update installed.
pub const UPDATE_KEEP: usize = 2;
/// Files that could not be read, moved aside instead of overwritten.
pub const UNREADABLE_KEEP: usize = 5;

const DAY_MS: u64 = 86_400_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Kind {
    Spaces,
    Agents,
}

impl Kind {
    pub const ALL: [Kind; 2] = [Kind::Spaces, Kind::Agents];

    pub fn parse(value: &str) -> Result<Kind, String> {
        match value {
            "spaces" => Ok(Kind::Spaces),
            "agents" => Ok(Kind::Agents),
            other => Err(format!("unknown session document {other:?}")),
        }
    }

    pub fn name(self) -> &'static str {
        match self {
            Kind::Spaces => "spaces",
            Kind::Agents => "agents",
        }
    }

    /// The store the previous builds wrote through the store plugin.
    pub fn legacy_file(self) -> &'static str {
        match self {
            Kind::Spaces => "terax-spaces.json",
            Kind::Agents => "terax-agent-restore.json",
        }
    }
}

/// Serializes with object keys sorted at every level, so a checksum does not
/// depend on the order a map happened to iterate in.
pub fn canonical_bytes(value: &Value) -> Vec<u8> {
    let mut out = Vec::new();
    write_canonical(value, &mut out);
    out
}

/// `serde_json::Map` may preserve insertion order, so keys are sorted here
/// rather than trusting its iteration order.
fn write_canonical(value: &Value, out: &mut Vec<u8>) {
    match value {
        Value::Object(map) => {
            let mut keys: Vec<&String> = map.keys().collect();
            keys.sort();
            out.push(b'{');
            for (index, key) in keys.into_iter().enumerate() {
                if index > 0 {
                    out.push(b',');
                }
                out.extend(serde_json::to_vec(key).unwrap_or_default());
                out.push(b':');
                write_canonical(&map[key], out);
            }
            out.push(b'}');
        }
        Value::Array(items) => {
            out.push(b'[');
            for (index, item) in items.iter().enumerate() {
                if index > 0 {
                    out.push(b',');
                }
                write_canonical(item, out);
            }
            out.push(b']');
        }
        other => out.extend(serde_json::to_vec(other).unwrap_or_default()),
    }
}

pub fn checksum(value: &Value) -> String {
    let digest = Sha256::digest(canonical_bytes(value));
    let mut hex = String::with_capacity(64);
    for byte in digest {
        hex.push_str(&format!("{byte:02x}"));
    }
    hex
}

pub struct Header<'a> {
    pub kind: Kind,
    pub seq: u64,
    pub saved_at: u64,
    pub reason: &'a str,
    pub app_version: &'a str,
}

/// The bytes of one stored document: the payload plus what is needed to tell a
/// whole file from a damaged one and a newer one from an older one.
pub fn encode(header: &Header<'_>, payload: &Value) -> Vec<u8> {
    let envelope = serde_json::json!({
        "format": FORMAT,
        "version": VERSION,
        "kind": header.kind.name(),
        "seq": header.seq,
        "savedAt": header.saved_at,
        "reason": header.reason,
        "appVersion": header.app_version,
        "checksum": checksum(payload),
        "payload": payload,
    });
    serde_json::to_vec(&envelope).unwrap_or_default()
}

#[derive(Clone, Debug, PartialEq)]
pub struct Decoded {
    pub seq: u64,
    pub saved_at: u64,
    pub reason: String,
    pub app_version: String,
    pub payload: Value,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Reject {
    Empty,
    /// Not JSON: cut short by a crash or overwritten with something else.
    NotJson,
    NotEnvelope,
    WrongKind(String),
    /// Written by a newer Terax; kept for it, never read here.
    Newer(u64),
    ChecksumMismatch,
    TooLarge(u64),
    Unreadable(String),
}

impl Reject {
    pub fn describe(&self) -> String {
        match self {
            Reject::Empty => "the file is empty".into(),
            Reject::NotJson => "the file is truncated or corrupt".into(),
            Reject::NotEnvelope => "the file is not a Terax session document".into(),
            Reject::WrongKind(kind) => format!("the file holds a {kind} document"),
            Reject::Newer(version) => {
                format!("the file was written by a newer Terax (format {version})")
            }
            Reject::ChecksumMismatch => "the checksum does not match the content".into(),
            Reject::TooLarge(bytes) => format!("the file is too large ({bytes} bytes)"),
            Reject::Unreadable(err) => format!("the file could not be read: {err}"),
        }
    }
}

pub fn decode(kind: Kind, bytes: &[u8]) -> Result<Decoded, Reject> {
    if bytes.iter().all(|byte| byte.is_ascii_whitespace()) {
        return Err(Reject::Empty);
    }
    let value: Value = serde_json::from_slice(bytes).map_err(|_| Reject::NotJson)?;
    let Value::Object(mut map) = value else {
        return Err(Reject::NotEnvelope);
    };
    if map.get("format").and_then(Value::as_str) != Some(FORMAT) {
        return Err(Reject::NotEnvelope);
    }
    let version = map.get("version").and_then(Value::as_u64).ok_or(Reject::NotEnvelope)?;
    if version > VERSION {
        return Err(Reject::Newer(version));
    }
    let stored_kind = map.get("kind").and_then(Value::as_str).unwrap_or_default();
    if stored_kind != kind.name() {
        return Err(Reject::WrongKind(stored_kind.to_string()));
    }
    let seq = map.get("seq").and_then(Value::as_u64).ok_or(Reject::NotEnvelope)?;
    let saved_at = map.get("savedAt").and_then(Value::as_u64).ok_or(Reject::NotEnvelope)?;
    let stored_checksum = map
        .get("checksum")
        .and_then(Value::as_str)
        .ok_or(Reject::NotEnvelope)?
        .to_string();
    let payload = map.remove("payload").ok_or(Reject::NotEnvelope)?;
    if checksum(&payload) != stored_checksum {
        return Err(Reject::ChecksumMismatch);
    }
    let text = |key: &str| map.get(key).and_then(Value::as_str).unwrap_or_default().to_string();
    Ok(Decoded {
        seq,
        saved_at,
        reason: text("reason"),
        app_version: text("appVersion"),
        payload,
    })
}

/// Why a generation was taken. Encoded in its file name.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Tag {
    /// Taken at most once a minute while the state changes.
    Recent,
    /// The state a launch found, before that launch rewrote it.
    Launch,
    Quit,
    Update,
    /// A primary that could not be read, moved aside so it is not overwritten.
    Unreadable,
}

impl Tag {
    pub fn name(self) -> &'static str {
        match self {
            Tag::Recent => "recent",
            Tag::Launch => "launch",
            Tag::Quit => "quit",
            Tag::Update => "update",
            Tag::Unreadable => "unreadable",
        }
    }

    pub fn parse(value: &str) -> Option<Tag> {
        Some(match value {
            "recent" => Tag::Recent,
            "launch" => Tag::Launch,
            "quit" => Tag::Quit,
            "update" => Tag::Update,
            "unreadable" => Tag::Unreadable,
            _ => return None,
        })
    }

    /// The generation tag a write with this reason takes, if it always takes one.
    pub fn for_reason(reason: &str) -> Option<Tag> {
        match reason {
            "quit" | "close" => Some(Tag::Quit),
            "update" => Some(Tag::Update),
            _ => None,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GenerationName {
    pub kind: Kind,
    pub saved_at: u64,
    pub seq: u64,
    pub tag: Tag,
}

impl GenerationName {
    pub fn file_name(&self) -> String {
        format!(
            "{}-{:013}-{:010}-{}.json",
            self.kind.name(),
            self.saved_at,
            self.seq,
            self.tag.name()
        )
    }

    pub fn parse(name: &str) -> Option<GenerationName> {
        let stem = name.strip_suffix(".json")?;
        let mut parts = stem.splitn(4, '-');
        let kind = Kind::parse(parts.next()?).ok()?;
        let saved_at = parts.next()?.parse().ok()?;
        let seq = parts.next()?.parse().ok()?;
        let tag = Tag::parse(parts.next()?)?;
        Some(GenerationName { kind, saved_at, seq, tag })
    }
}

/// Which generations of one document to delete: everything outside the newest
/// `RECENT_KEEP`, the newest of each of the last `DAILY_KEEP` days, the newest
/// launch and update snapshots, and the newest unreadable files.
pub fn generations_to_remove(generations: &[GenerationName]) -> Vec<GenerationName> {
    let mut readable: Vec<&GenerationName> = generations
        .iter()
        .filter(|generation| generation.tag != Tag::Unreadable)
        .collect();
    readable.sort_by(|a, b| (b.seq, b.saved_at).cmp(&(a.seq, a.saved_at)));
    let mut keep: Vec<&GenerationName> = Vec::new();
    keep.extend(readable.iter().take(RECENT_KEEP).copied());
    keep.extend(
        readable
            .iter()
            .filter(|generation| generation.tag == Tag::Launch)
            .take(LAUNCH_KEEP)
            .copied(),
    );
    keep.extend(
        readable
            .iter()
            .filter(|generation| generation.tag == Tag::Update)
            .take(UPDATE_KEEP)
            .copied(),
    );
    let mut days: Vec<u64> = Vec::new();
    for generation in &readable {
        let day = generation.saved_at / DAY_MS;
        if days.contains(&day) {
            continue;
        }
        if days.len() == DAILY_KEEP {
            break;
        }
        days.push(day);
        keep.push(generation);
    }
    let mut unreadable: Vec<&GenerationName> = generations
        .iter()
        .filter(|generation| generation.tag == Tag::Unreadable)
        .collect();
    unreadable.sort_by(|a, b| b.saved_at.cmp(&a.saved_at));
    keep.extend(unreadable.into_iter().take(UNREADABLE_KEEP));

    generations
        .iter()
        .filter(|generation| !keep.contains(generation))
        .cloned()
        .collect()
}

/// The legacy store shape (`spaces`, `activeId`, one `state:<id>` key per
/// space) of a spaces payload, so an older build still opens the same tabs.
pub fn legacy_spaces_document(payload: &Value) -> Option<Map<String, Value>> {
    let doc = payload.as_object()?;
    let mut out = Map::new();
    out.insert(
        "spaces".into(),
        doc.get("spaces").cloned().unwrap_or(Value::Array(Vec::new())),
    );
    out.insert("activeId".into(), doc.get("activeId").cloned().unwrap_or(Value::Null));
    if let Some(states) = doc.get("states").and_then(Value::as_object) {
        for (id, state) in states {
            out.insert(format!("state:{id}"), state.clone());
        }
    }
    Some(out)
}

/// Key the mirror carries so a launch can tell its own untouched mirror from
/// a store an older build wrote after it.
pub const MIRROR_MARK: &str = "teraxSessionMirror";

pub fn mark_mirror(mut doc: Map<String, Value>, seq: u64) -> Value {
    doc.remove(MIRROR_MARK);
    let sum = checksum(&Value::Object(doc.clone()));
    doc.insert(MIRROR_MARK.into(), serde_json::json!({ "seq": seq, "checksum": sum }));
    Value::Object(doc)
}

/// The vault seq a legacy store mirrors, when it is still exactly the mirror
/// this vault wrote; None when an older build has changed it since, or it
/// never was one.
pub fn untouched_mirror_seq(doc: &Value) -> Option<u64> {
    let map = doc.as_object()?;
    let mark = map.get(MIRROR_MARK)?.as_object()?;
    let seq = mark.get("seq")?.as_u64()?;
    let sum = mark.get("checksum")?.as_str()?;
    let mut rest = map.clone();
    rest.remove(MIRROR_MARK);
    (checksum(&Value::Object(rest)) == sum).then_some(seq)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn header(seq: u64) -> Header<'static> {
        Header { kind: Kind::Spaces, seq, saved_at: 1_700_000_000_000, reason: "change", app_version: "1.0.0" }
    }

    #[test]
    fn a_document_round_trips() {
        let payload = json!({ "schema": 1, "spaces": [{ "id": "a", "name": "A" }], "pi": 0.1 + 0.2 });
        let bytes = encode(&header(7), &payload);
        let decoded = decode(Kind::Spaces, &bytes).unwrap();
        assert_eq!(decoded.seq, 7);
        assert_eq!(decoded.payload, payload);
        assert_eq!(decoded.reason, "change");
    }

    #[test]
    fn the_checksum_ignores_key_order() {
        let a: Value = serde_json::from_str(r#"{"b":1,"a":{"y":[1,{"q":2,"p":3}],"x":null}}"#).unwrap();
        let b: Value = serde_json::from_str(r#"{"a":{"x":null,"y":[1,{"p":3,"q":2}]},"b":1}"#).unwrap();
        assert_eq!(checksum(&a), checksum(&b));
        assert_ne!(checksum(&a), checksum(&json!({ "b": 2 })));
    }

    #[test]
    fn damaged_files_are_told_apart() {
        let bytes = encode(&header(1), &json!({ "spaces": [] }));
        assert_eq!(decode(Kind::Spaces, b""), Err(Reject::Empty));
        assert_eq!(decode(Kind::Spaces, &bytes[..bytes.len() / 2]), Err(Reject::NotJson));
        assert_eq!(decode(Kind::Spaces, b"[1,2]"), Err(Reject::NotEnvelope));
        assert_eq!(decode(Kind::Agents, &bytes), Err(Reject::WrongKind("spaces".into())));
        let tampered = String::from_utf8(bytes.clone()).unwrap().replace("\"spaces\":[]", "\"spaces\":[1]");
        assert_eq!(decode(Kind::Spaces, tampered.as_bytes()), Err(Reject::ChecksumMismatch));
        let newer = String::from_utf8(bytes).unwrap().replace("\"version\":1", "\"version\":2");
        assert_eq!(decode(Kind::Spaces, newer.as_bytes()), Err(Reject::Newer(2)));
    }

    #[test]
    fn generation_names_round_trip() {
        let name = GenerationName { kind: Kind::Agents, saved_at: 1_700_000_000_123, seq: 42, tag: Tag::Launch };
        assert_eq!(name.file_name(), "agents-1700000000123-0000000042-launch.json");
        assert_eq!(GenerationName::parse(&name.file_name()), Some(name));
        assert_eq!(GenerationName::parse("agents-x-1-launch.json"), None);
        assert_eq!(GenerationName::parse("agents-1-1-other.json"), None);
    }

    fn generation(seq: u64, day: u64, tag: Tag) -> GenerationName {
        GenerationName { kind: Kind::Spaces, saved_at: day * DAY_MS + seq, seq, tag }
    }

    #[test]
    fn keeps_recent_daily_launch_and_update_generations() {
        let mut all = Vec::new();
        // Ten days, ten generations a day, seq growing with time.
        for day in 0..10u64 {
            for n in 0..10u64 {
                let seq = day * 10 + n + 1;
                let tag = if n == 0 { Tag::Launch } else if n == 5 && day < 3 { Tag::Update } else { Tag::Recent };
                all.push(generation(seq, day, tag));
            }
        }
        all.push(GenerationName { kind: Kind::Spaces, saved_at: 5, seq: 0, tag: Tag::Unreadable });
        let removed = generations_to_remove(&all);
        let kept: Vec<&GenerationName> = all.iter().filter(|g| !removed.contains(g)).collect();
        // The newest five.
        for seq in 96..=100 {
            assert!(kept.iter().any(|g| g.seq == seq), "recent {seq}");
        }
        // The newest of each of the last seven days.
        for day in 3..10u64 {
            assert!(kept.iter().any(|g| g.seq == day * 10 + 10), "daily {day}");
        }
        assert!(!kept.iter().any(|g| g.seq == 20), "day 1 is older than seven days");
        // Three launch snapshots and two update snapshots.
        assert_eq!(kept.iter().filter(|g| g.tag == Tag::Launch).count(), 3);
        assert!(kept.iter().any(|g| g.seq == 26) && kept.iter().any(|g| g.seq == 16));
        assert!(kept.iter().any(|g| g.tag == Tag::Unreadable));
        assert!(kept.len() < all.len());
    }

    #[test]
    fn a_short_history_is_kept_whole() {
        let all: Vec<GenerationName> = (1..=4).map(|seq| generation(seq, 0, Tag::Recent)).collect();
        assert!(generations_to_remove(&all).is_empty());
    }

    #[test]
    fn the_legacy_mirror_is_recognised_until_an_older_build_changes_it() {
        let payload = json!({
            "schema": 1,
            "spaces": [{ "id": "a" }],
            "activeId": "a",
            "states": { "a": { "tabs": [], "activeTabIndex": 0 } }
        });
        let legacy = legacy_spaces_document(&payload).unwrap();
        assert!(legacy.contains_key("state:a"));
        let mirror = mark_mirror(legacy, 9);
        assert_eq!(untouched_mirror_seq(&mirror), Some(9));
        let mut changed = mirror.clone();
        changed["activeId"] = json!("b");
        assert_eq!(untouched_mirror_seq(&changed), None);
        assert_eq!(untouched_mirror_seq(&json!({ "spaces": [] })), None);
    }
}
