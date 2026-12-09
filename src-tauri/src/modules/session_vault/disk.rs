//! The vault on disk: `<app data>/session/<kind>.json` plus its generations in
//! `<app data>/session/generations/`.
//!
//! A write goes to a temp file that is synced and read back before it is
//! renamed over the primary, and the primary is read back again after the
//! rename; a write that fails any step leaves the previous primary in place.
//! Generations are full copies, not hard links: a link would share the
//! primary's blocks, so damage to them would reach every generation at once.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::Instant;

use serde::Serialize;
use serde_json::Value;

use super::core::{
    decode, encode, generations_to_remove, legacy_spaces_document, mark_mirror, untouched_mirror_seq,
    Decoded, GenerationName, Header, Kind, Reject, Tag, MIRROR_MARK,
};

pub const DIR: &str = "session";
pub const GENERATIONS: &str = "generations";
/// Copies of the stores older builds wrote, taken when they are imported.
pub const LEGACY_BACKUPS: &str = "legacy";
const LEGACY_BACKUPS_KEEP: usize = 3;
pub const MAX_FILE_BYTES: u64 = 32 * 1024 * 1024;
/// A recent generation is taken at most this often while the state changes.
pub const GENERATION_EVERY_MS: u64 = 60_000;

#[derive(Clone, Debug, Default)]
pub struct KindState {
    pub loaded: bool,
    pub last_seq: u64,
    pub last_generation_at: u64,
    pub last_write: Option<WriteReport>,
    pub last_error: Option<String>,
    pub last_load: Option<LoadSummary>,
    pub mirrored_seq: u64,
    /// The newest spaces payload, so the exit path can mirror it without
    /// reading it back.
    pub last_payload: Option<Value>,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct WriteReport {
    pub kind: &'static str,
    pub seq: u64,
    pub saved_at: u64,
    pub reason: String,
    pub bytes: u64,
    pub path: String,
    /// True once the temp file and the renamed primary both read back equal
    /// to what was written. A write that cannot verify is an error instead.
    pub verified: bool,
    pub generation: Option<String>,
    pub duration_ms: u64,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Rejected {
    pub file: String,
    pub reason: String,
}

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Source {
    Primary,
    Generation,
    Legacy,
    None,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LoadSummary {
    pub kind: &'static str,
    pub source: Source,
    /// Relative to the app data dir.
    pub file: Option<String>,
    pub seq: u64,
    pub saved_at: u64,
    pub app_version: String,
    /// "vault" for an envelope payload, "legacy" for an older build's store.
    pub format: &'static str,
    pub rejected: Vec<Rejected>,
    /// Where an unreadable primary was moved, so it is never overwritten.
    pub quarantined: Option<String>,
    pub launch_generation: Option<String>,
    pub legacy_backup: Option<String>,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct LoadReport {
    #[serde(flatten)]
    pub summary: LoadSummary,
    pub payload: Option<Value>,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GenerationInfo {
    pub file: String,
    pub seq: u64,
    pub saved_at: u64,
    pub tag: &'static str,
    pub bytes: u64,
}

/// Failures injected by tests at the steps a crash or a bad disk can hit.
#[derive(Clone, Copy, Debug, Default)]
pub struct Faults {
    pub corrupt_temp: bool,
    pub stop_before_rename: bool,
    pub corrupt_after_rename: bool,
}

pub struct Vault {
    data_dir: PathBuf,
    app_version: String,
}

struct Candidate {
    file: String,
    decoded: Decoded,
    source: Source,
}

impl Vault {
    pub fn new(data_dir: PathBuf, app_version: impl Into<String>) -> Vault {
        Vault { data_dir, app_version: app_version.into() }
    }

    pub fn dir(&self) -> PathBuf {
        self.data_dir.join(DIR)
    }

    fn generations_dir(&self) -> PathBuf {
        self.dir().join(GENERATIONS)
    }

    pub fn primary(&self, kind: Kind) -> PathBuf {
        self.dir().join(format!("{}.json", kind.name()))
    }

    fn primary_rel(kind: Kind) -> String {
        format!("{DIR}/{}.json", kind.name())
    }

    fn generation_rel(name: &str) -> String {
        format!("{DIR}/{GENERATIONS}/{name}")
    }

    fn legacy_path(&self, kind: Kind) -> PathBuf {
        self.data_dir.join(kind.legacy_file())
    }

    pub fn write(
        &self,
        state: &mut KindState,
        kind: Kind,
        payload: &Value,
        reason: &str,
        now: u64,
    ) -> Result<WriteReport, String> {
        self.write_with(state, kind, payload, reason, now, Faults::default())
    }

    pub fn write_with(
        &self,
        state: &mut KindState,
        kind: Kind,
        payload: &Value,
        reason: &str,
        now: u64,
        faults: Faults,
    ) -> Result<WriteReport, String> {
        let started = Instant::now();
        let result = self.write_inner(state, kind, payload, reason, now, faults, started);
        match &result {
            Ok(report) => {
                state.last_write = Some(report.clone());
                state.last_error = None;
            }
            Err(err) => state.last_error = Some(err.clone()),
        }
        result
    }

    #[allow(clippy::too_many_arguments)]
    fn write_inner(
        &self,
        state: &mut KindState,
        kind: Kind,
        payload: &Value,
        reason: &str,
        now: u64,
        faults: Faults,
        started: Instant,
    ) -> Result<WriteReport, String> {
        let dir = self.dir();
        ensure_private_dir(&dir)?;
        if !state.loaded {
            // A write before any load still has to land above every seq on
            // disk, or a launch would prefer an older generation to it.
            state.last_seq = state.last_seq.max(self.max_seq_on_disk(kind));
        }
        let seq = state.last_seq + 1;
        let header = Header { kind, seq, saved_at: now, reason, app_version: &self.app_version };
        let bytes = encode(&header, payload);
        if bytes.len() as u64 > MAX_FILE_BYTES {
            return Err(format!(
                "the {} snapshot is {} bytes, over the {} byte limit; the previous snapshot is kept",
                kind.name(),
                bytes.len(),
                MAX_FILE_BYTES
            ));
        }

        let tmp = dir.join(format!(".{}.json.tmp-{}-{seq}", kind.name(), std::process::id()));
        write_synced(&tmp, &bytes).map_err(|err| {
            let _ = fs::remove_file(&tmp);
            format!("could not write the {} snapshot: {err}", kind.name())
        })?;
        if faults.corrupt_temp {
            let _ = fs::write(&tmp, &bytes[..bytes.len() / 2]);
        }
        if let Err(err) = verify_file(&tmp, &bytes, kind) {
            let _ = fs::remove_file(&tmp);
            return Err(format!(
                "the new {} snapshot did not read back intact ({err}); the previous snapshot is kept",
                kind.name()
            ));
        }
        if faults.stop_before_rename {
            return Err("interrupted before the rename".into());
        }
        let primary = self.primary(kind);
        fs::rename(&tmp, &primary).map_err(|err| {
            let _ = fs::remove_file(&tmp);
            format!("could not replace the {} snapshot: {err}", kind.name())
        })?;
        sync_dir(&dir);
        if faults.corrupt_after_rename {
            let _ = fs::write(&primary, b"{\"format\":");
        }
        state.last_seq = seq;
        verify_file(&primary, &bytes, kind).map_err(|err| {
            format!(
                "the {} snapshot did not read back intact after it was saved ({err}); the generations keep the last good one",
                kind.name()
            )
        })?;

        let tag = Tag::for_reason(reason).or_else(|| {
            (now.saturating_sub(state.last_generation_at) >= GENERATION_EVERY_MS).then_some(Tag::Recent)
        });
        let generation = match tag {
            Some(tag) => {
                let name = GenerationName { kind, saved_at: now, seq, tag };
                match self.keep_generation(&bytes, &name) {
                    Ok(()) => {
                        state.last_generation_at = now;
                        self.prune(kind);
                        Some(Self::generation_rel(&name.file_name()))
                    }
                    Err(err) => {
                        log::warn!("session vault: could not keep a {} generation: {err}", kind.name());
                        None
                    }
                }
            }
            None => None,
        };

        match kind {
            Kind::Spaces => {
                state.last_payload = Some(payload.clone());
                if generation.is_some() {
                    if let Err(err) = self.write_legacy_mirror(state) {
                        log::warn!("session vault: the legacy spaces mirror was not written: {err}");
                    }
                }
            }
            Kind::Agents => self.retire_legacy_agents(now),
        }

        Ok(WriteReport {
            kind: kind.name(),
            seq,
            saved_at: now,
            reason: reason.to_string(),
            bytes: bytes.len() as u64,
            path: Self::primary_rel(kind),
            verified: true,
            generation,
            duration_ms: started.elapsed().as_millis() as u64,
        })
    }

    /// Writes the spaces store older builds read, from the newest payload, so
    /// going back to one of them opens the same tabs. Atomic like the vault.
    pub fn write_legacy_mirror(&self, state: &mut KindState) -> Result<(), String> {
        if state.last_seq <= state.mirrored_seq {
            return Ok(());
        }
        let Some(payload) = state.last_payload.as_ref() else {
            return Ok(());
        };
        let doc = legacy_spaces_document(payload).ok_or("the spaces payload is not an object")?;
        let marked = mark_mirror(doc, state.last_seq);
        let bytes = serde_json::to_vec(&marked).map_err(|e| e.to_string())?;
        write_atomic(&self.legacy_path(Kind::Spaces), &bytes)?;
        state.mirrored_seq = state.last_seq;
        Ok(())
    }

    /// Once the vault holds the agent sessions, the old store is moved aside:
    /// an older build would otherwise offer sessions that ended long ago.
    fn retire_legacy_agents(&self, now: u64) {
        let legacy = self.legacy_path(Kind::Agents);
        if !legacy.exists() {
            return;
        }
        let backups = self.dir().join(LEGACY_BACKUPS);
        if ensure_private_dir(&backups).is_err() {
            return;
        }
        let target = backups.join(format!("terax-agent-restore-{now}.json"));
        if let Err(err) = fs::rename(&legacy, &target) {
            log::warn!("session vault: the old agent restore store was not moved aside: {err}");
        }
    }

    fn keep_generation(&self, bytes: &[u8], name: &GenerationName) -> Result<(), String> {
        let dir = self.generations_dir();
        ensure_private_dir(&dir)?;
        let target = dir.join(name.file_name());
        if target.exists() {
            return Ok(());
        }
        write_atomic(&target, bytes)
    }

    fn generation_names(&self, kind: Kind) -> Vec<GenerationName> {
        let Ok(entries) = fs::read_dir(self.generations_dir()) else {
            return Vec::new();
        };
        entries
            .flatten()
            .filter_map(|entry| GenerationName::parse(&entry.file_name().to_string_lossy()))
            .filter(|name| name.kind == kind)
            .collect()
    }

    fn prune(&self, kind: Kind) {
        let dir = self.generations_dir();
        for name in generations_to_remove(&self.generation_names(kind)) {
            let _ = fs::remove_file(dir.join(name.file_name()));
        }
    }

    fn max_seq_on_disk(&self, kind: Kind) -> u64 {
        let from_primary = read_capped(&self.primary(kind))
            .ok()
            .and_then(|bytes| decode(kind, &bytes).ok())
            .map(|decoded| decoded.seq)
            .unwrap_or(0);
        self.generation_names(kind)
            .iter()
            .map(|name| name.seq)
            .chain([from_primary])
            .max()
            .unwrap_or(0)
    }

    pub fn generations(&self, kind: Kind) -> Vec<GenerationInfo> {
        let dir = self.generations_dir();
        let mut names = self.generation_names(kind);
        names.sort_by(|a, b| (b.seq, b.saved_at).cmp(&(a.seq, a.saved_at)));
        names
            .into_iter()
            .map(|name| {
                let file = name.file_name();
                let bytes = fs::metadata(dir.join(&file)).map(|meta| meta.len()).unwrap_or(0);
                GenerationInfo { file: Self::generation_rel(&file), seq: name.seq, saved_at: name.saved_at, tag: name.tag.name(), bytes }
            })
            .collect()
    }

    /// Reads the newest valid snapshot of `kind`.
    ///
    /// The primary and the generations are ranked by seq; the store an older
    /// build wrote is used when the vault has nothing valid, or when an older
    /// build changed it after this vault last saved (a downgrade and back).
    /// `skip` names files the caller found unusable, so it can ask for the next
    /// one. The first load of a launch also moves an unreadable primary aside
    /// and keeps the primary it found as a launch generation.
    pub fn load(&self, state: &mut KindState, kind: Kind, skip: &[String], now: u64) -> LoadReport {
        let first = !state.loaded;
        if first {
            self.remove_stale_temps(kind);
        }
        let mut rejected = Vec::new();
        let mut quarantined = None;
        let mut launch_generation = None;
        let mut max_seq = 0u64;

        // A generation with the seq of a skipped file holds the same document,
        // so it is skipped with it rather than offered again.
        let mut skip_seqs: Vec<u64> = skip
            .iter()
            .filter_map(|file| file.rsplit('/').next())
            .filter_map(GenerationName::parse)
            .map(|name| name.seq)
            .collect();
        let primary_path = self.primary(kind);
        let primary_rel = Self::primary_rel(kind);
        let mut primary: Option<Candidate> = None;
        if primary_path.exists() {
            match read_capped(&primary_path).and_then(|bytes| decode(kind, &bytes).map(|decoded| (bytes, decoded))) {
                Ok((bytes, decoded)) => {
                    max_seq = max_seq.max(decoded.seq);
                    // The state this launch found, kept before anything it
                    // writes replaces it, whichever candidate wins below.
                    if first {
                        let name = GenerationName { kind, saved_at: decoded.saved_at, seq: decoded.seq, tag: Tag::Launch };
                        if self.keep_generation(&bytes, &name).is_ok() {
                            self.prune(kind);
                            launch_generation = Some(Self::generation_rel(&name.file_name()));
                        }
                    }
                    if skip.contains(&primary_rel) {
                        skip_seqs.push(decoded.seq);
                    } else {
                        primary = Some(Candidate { file: primary_rel.clone(), decoded, source: Source::Primary });
                    }
                }
                Err(reject) => {
                    rejected.push(Rejected { file: primary_rel.clone(), reason: reject.describe() });
                    if first {
                        let name = GenerationName { kind, saved_at: now, seq: 0, tag: Tag::Unreadable };
                        let gen_dir = self.generations_dir();
                        if ensure_private_dir(&gen_dir).is_ok() && fs::rename(&primary_path, gen_dir.join(name.file_name())).is_ok() {
                            sync_dir(&gen_dir);
                            quarantined = Some(Self::generation_rel(&name.file_name()));
                        }
                    }
                }
            }
        }

        let mut names = self.generation_names(kind);
        names.retain(|name| name.tag != Tag::Unreadable);
        names.sort_by(|a, b| (b.seq, b.saved_at).cmp(&(a.seq, a.saved_at)));
        max_seq = names.iter().map(|name| name.seq).chain([max_seq]).max().unwrap_or(0);
        let mut generation: Option<Candidate> = None;
        for name in &names {
            if primary.as_ref().is_some_and(|p| p.decoded.seq >= name.seq) {
                break;
            }
            let file = Self::generation_rel(&name.file_name());
            if skip.contains(&file) || skip_seqs.contains(&name.seq) {
                continue;
            }
            let path = self.generations_dir().join(name.file_name());
            match read_capped(&path).and_then(|bytes| decode(kind, &bytes)) {
                Ok(decoded) => {
                    generation = Some(Candidate { file, decoded, source: Source::Generation });
                    break;
                }
                Err(reject) => rejected.push(Rejected { file, reason: reject.describe() }),
            }
        }
        let vault_best = match (primary, generation) {
            (Some(p), Some(g)) => Some(if g.decoded.seq > p.decoded.seq { g } else { p }),
            (p, g) => p.or(g),
        };

        let legacy = self.read_legacy(kind, skip, &mut rejected);
        let use_legacy = match (&legacy, &vault_best) {
            (None, _) => false,
            (Some(_), None) => true,
            (Some(legacy), Some(best)) => {
                kind == Kind::Spaces && legacy.mirror_seq.is_none() && legacy.mtime > best.decoded.saved_at
            }
        };

        state.loaded = true;
        state.last_seq = state.last_seq.max(max_seq);

        let mut legacy_backup = None;
        let (summary, payload) = if use_legacy {
            let legacy = legacy.expect("legacy candidate");
            if first {
                legacy_backup = self.backup_legacy(kind, now);
            }
            (
                LoadSummary {
                    kind: kind.name(),
                    source: Source::Legacy,
                    file: Some(kind.legacy_file().to_string()),
                    seq: 0,
                    saved_at: legacy.mtime,
                    app_version: String::new(),
                    format: "legacy",
                    rejected,
                    quarantined,
                    launch_generation,
                    legacy_backup,
                },
                Some(legacy.payload),
            )
        } else if let Some(best) = vault_best {
            if kind == Kind::Spaces {
                state.last_payload = Some(best.decoded.payload.clone());
                state.mirrored_seq = state.mirrored_seq.max(legacy_mirror_seq(&legacy));
            }
            (
                LoadSummary {
                    kind: kind.name(),
                    source: best.source,
                    file: Some(best.file),
                    seq: best.decoded.seq,
                    saved_at: best.decoded.saved_at,
                    app_version: best.decoded.app_version,
                    format: "vault",
                    rejected,
                    quarantined,
                    launch_generation,
                    legacy_backup,
                },
                Some(best.decoded.payload),
            )
        } else {
            (
                LoadSummary {
                    kind: kind.name(),
                    source: Source::None,
                    file: None,
                    seq: 0,
                    saved_at: 0,
                    app_version: String::new(),
                    format: "vault",
                    rejected,
                    quarantined,
                    launch_generation: None,
                    legacy_backup: None,
                },
                None,
            )
        };
        state.last_load = Some(summary.clone());
        LoadReport { summary, payload }
    }

    fn read_legacy(&self, kind: Kind, skip: &[String], rejected: &mut Vec<Rejected>) -> Option<LegacyCandidate> {
        let path = self.legacy_path(kind);
        let file = kind.legacy_file().to_string();
        if !path.exists() || skip.contains(&file) {
            return None;
        }
        let parsed = read_capped(&path).and_then(|bytes| {
            if bytes.iter().all(|byte| byte.is_ascii_whitespace()) {
                return Err(Reject::Empty);
            }
            serde_json::from_slice::<Value>(&bytes).map_err(|_| Reject::NotJson)
        });
        match parsed {
            Ok(Value::Object(mut map)) => {
                let mirror_seq = untouched_mirror_seq(&Value::Object(map.clone()));
                map.remove(MIRROR_MARK);
                Some(LegacyCandidate { payload: Value::Object(map), mtime: mtime_ms(&path), mirror_seq })
            }
            Ok(_) => {
                rejected.push(Rejected { file, reason: Reject::NotEnvelope.describe() });
                None
            }
            Err(reject) => {
                rejected.push(Rejected { file, reason: reject.describe() });
                None
            }
        }
    }

    fn backup_legacy(&self, kind: Kind, now: u64) -> Option<String> {
        let dir = self.dir().join(LEGACY_BACKUPS);
        ensure_private_dir(&dir).ok()?;
        let stem = kind.legacy_file().trim_end_matches(".json");
        let name = format!("{stem}-{now}.json");
        let bytes = fs::read(self.legacy_path(kind)).ok()?;
        write_atomic(&dir.join(&name), &bytes).ok()?;
        let mut existing: Vec<String> = fs::read_dir(&dir)
            .map(|entries| {
                entries
                    .flatten()
                    .map(|entry| entry.file_name().to_string_lossy().into_owned())
                    .filter(|file| file.starts_with(&format!("{stem}-")))
                    .collect()
            })
            .unwrap_or_default();
        existing.sort();
        while existing.len() > LEGACY_BACKUPS_KEEP {
            let _ = fs::remove_file(dir.join(existing.remove(0)));
        }
        Some(format!("{DIR}/{LEGACY_BACKUPS}/{name}"))
    }

    /// Temp files left by a write a crash interrupted before its rename. They
    /// were never the primary, so the primary already holds the last good one.
    fn remove_stale_temps(&self, kind: Kind) {
        let prefix = format!(".{}.json.tmp-", kind.name());
        let Ok(entries) = fs::read_dir(self.dir()) else {
            return;
        };
        for entry in entries.flatten() {
            if entry.file_name().to_string_lossy().starts_with(&prefix) {
                let _ = fs::remove_file(entry.path());
            }
        }
    }
}

struct LegacyCandidate {
    payload: Value,
    mtime: u64,
    mirror_seq: Option<u64>,
}

fn legacy_mirror_seq(legacy: &Option<LegacyCandidate>) -> u64 {
    legacy.as_ref().and_then(|legacy| legacy.mirror_seq).unwrap_or(0)
}

fn read_capped(path: &Path) -> Result<Vec<u8>, Reject> {
    let meta = fs::metadata(path).map_err(|e| Reject::Unreadable(e.to_string()))?;
    if meta.len() > MAX_FILE_BYTES {
        return Err(Reject::TooLarge(meta.len()));
    }
    fs::read(path).map_err(|e| Reject::Unreadable(e.to_string()))
}

fn verify_file(path: &Path, expected: &[u8], kind: Kind) -> Result<(), String> {
    let actual = fs::read(path).map_err(|e| e.to_string())?;
    if actual != expected {
        return Err("content differs from what was written".into());
    }
    decode(kind, &actual).map(|_| ()).map_err(|reject| reject.describe())
}

fn write_synced(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let mut file = fs::OpenOptions::new().write(true).create(true).truncate(true).open(path)?;
    set_private_file(path);
    file.write_all(bytes)?;
    file.sync_all()
}

/// Temp file, sync, rename, sync the directory.
pub fn write_atomic(target: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = target.parent().ok_or("path has no parent")?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let name = target.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let tmp = parent.join(format!(".{name}.tmp-{}", std::process::id()));
    write_synced(&tmp, bytes).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        e.to_string()
    })?;
    fs::rename(&tmp, target).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        e.to_string()
    })?;
    sync_dir(parent);
    Ok(())
}

fn ensure_private_dir(dir: &Path) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| format!("could not create {}: {e}", dir.display()))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(dir, fs::Permissions::from_mode(0o700));
    }
    Ok(())
}

fn set_private_file(_path: &Path) {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(_path, fs::Permissions::from_mode(0o600));
    }
}

/// Makes a rename durable: without it a power loss can keep the old entry.
fn sync_dir(_dir: &Path) {
    #[cfg(unix)]
    if let Ok(dir) = fs::File::open(_dir) {
        let _ = dir.sync_all();
    }
}

fn mtime_ms(path: &Path) -> u64 {
    fs::metadata(path)
        .and_then(|meta| meta.modified())
        .ok()
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    struct Temp(PathBuf);
    impl Drop for Temp {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn temp(name: &str) -> (Temp, Vault) {
        let dir = std::env::temp_dir().join(format!(
            "terax-vault-{name}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        (Temp(dir.clone()), Vault::new(dir, "test"))
    }

    fn spaces(tabs: usize) -> Value {
        let tabs: Vec<Value> = (0..tabs)
            .map(|i| json!({ "kind": "terminal", "tree": { "kind": "leaf", "cwd": format!("/w/{i}") }, "customTitle": format!("tab {i}") }))
            .collect();
        json!({
            "schema": 1,
            "spaces": [{ "id": "a", "name": "A" }],
            "activeId": "a",
            "states": { "a": { "tabs": tabs, "activeTabIndex": 0 } }
        })
    }

    const T0: u64 = 1_800_000_000_000;

    #[test]
    fn writes_verifies_and_reads_back() {
        let (_t, vault) = temp("roundtrip");
        let mut state = KindState::default();
        let load = vault.load(&mut state, Kind::Spaces, &[], T0);
        assert_eq!(load.summary.source, Source::None);
        let report = vault.write(&mut state, Kind::Spaces, &spaces(3), "change", T0 + 1).unwrap();
        assert!(report.verified);
        assert_eq!(report.seq, 1);
        assert!(report.generation.is_some(), "the first write keeps a generation");

        let mut next = KindState::default();
        let load = vault.load(&mut next, Kind::Spaces, &[], T0 + 2);
        assert_eq!(load.summary.source, Source::Primary);
        assert_eq!(load.payload, Some(spaces(3)));
        assert!(load.summary.launch_generation.is_some());
        // The next launch writes above everything on disk.
        let report = vault.write(&mut next, Kind::Spaces, &spaces(4), "change", T0 + 3).unwrap();
        assert_eq!(report.seq, 2);
    }

    #[test]
    fn a_large_session_round_trips() {
        let (_t, vault) = temp("large");
        let mut state = KindState::default();
        vault.load(&mut state, Kind::Spaces, &[], T0);
        let payload = spaces(400);
        vault.write(&mut state, Kind::Spaces, &payload, "change", T0).unwrap();
        let mut next = KindState::default();
        assert_eq!(vault.load(&mut next, Kind::Spaces, &[], T0 + 1).payload, Some(payload));
    }

    #[test]
    fn a_truncated_primary_falls_back_to_the_newest_generation_and_is_kept() {
        let (_t, vault) = temp("truncated");
        let mut state = KindState::default();
        vault.load(&mut state, Kind::Spaces, &[], T0);
        vault.write(&mut state, Kind::Spaces, &spaces(2), "change", T0).unwrap();
        vault.write(&mut state, Kind::Spaces, &spaces(5), "change", T0 + GENERATION_EVERY_MS).unwrap();
        let bytes = fs::read(vault.primary(Kind::Spaces)).unwrap();
        fs::write(vault.primary(Kind::Spaces), &bytes[..bytes.len() / 3]).unwrap();

        let mut next = KindState::default();
        let load = vault.load(&mut next, Kind::Spaces, &[], T0 + 2 * GENERATION_EVERY_MS);
        assert_eq!(load.summary.source, Source::Generation);
        assert_eq!(load.payload, Some(spaces(5)));
        assert_eq!(load.summary.rejected[0].reason, "the file is truncated or corrupt");
        let quarantined = load.summary.quarantined.unwrap();
        assert!(vault.data_dir.join(&quarantined).exists(), "the damaged file is kept");
        assert!(!vault.primary(Kind::Spaces).exists());
        // The next write lands above the quarantined file and the generations.
        let report = vault.write(&mut next, Kind::Spaces, &spaces(6), "change", T0 + 3 * GENERATION_EVERY_MS).unwrap();
        assert_eq!(report.seq, 3);
    }

    #[test]
    fn a_missing_primary_falls_back_to_a_generation() {
        let (_t, vault) = temp("missing");
        let mut state = KindState::default();
        vault.load(&mut state, Kind::Agents, &[], T0);
        vault.write(&mut state, Kind::Agents, &json!({ "version": 1, "sessions": [] }), "quit", T0).unwrap();
        fs::remove_file(vault.primary(Kind::Agents)).unwrap();
        let mut next = KindState::default();
        let load = vault.load(&mut next, Kind::Agents, &[], T0 + 1);
        assert_eq!(load.summary.source, Source::Generation);
        assert!(load.summary.file.unwrap().ends_with("-quit.json"));
    }

    #[test]
    fn a_corrupt_generation_is_skipped_for_an_older_valid_one() {
        let (_t, vault) = temp("corrupt-gen");
        let mut state = KindState::default();
        vault.load(&mut state, Kind::Spaces, &[], T0);
        vault.write(&mut state, Kind::Spaces, &spaces(1), "change", T0).unwrap();
        vault.write(&mut state, Kind::Spaces, &spaces(2), "change", T0 + GENERATION_EVERY_MS).unwrap();
        fs::remove_file(vault.primary(Kind::Spaces)).unwrap();
        let newest = vault.generations(Kind::Spaces)[0].file.clone();
        // A generation is a hard link of a past primary; corrupt it in place.
        let path = vault.data_dir.join(&newest);
        fs::remove_file(&path).unwrap();
        fs::write(&path, b"garbage").unwrap();
        let mut next = KindState::default();
        let load = vault.load(&mut next, Kind::Spaces, &[], T0 + 2 * GENERATION_EVERY_MS);
        assert_eq!(load.payload, Some(spaces(1)));
        assert_eq!(load.summary.rejected.len(), 1);
    }

    #[test]
    fn the_caller_can_skip_a_snapshot_it_cannot_use() {
        let (_t, vault) = temp("skip");
        let mut state = KindState::default();
        vault.load(&mut state, Kind::Spaces, &[], T0);
        vault.write(&mut state, Kind::Spaces, &spaces(1), "change", T0).unwrap();
        vault.write(&mut state, Kind::Spaces, &json!({ "schema": 99 }), "change", T0 + GENERATION_EVERY_MS).unwrap();
        let mut next = KindState::default();
        let first = vault.load(&mut next, Kind::Spaces, &[], T0 + 1);
        assert_eq!(first.payload, Some(json!({ "schema": 99 })));
        // The launch and recent generations of the skipped primary share its
        // seq, so the next candidate is the older document.
        let skip = vec![first.summary.file.clone().unwrap()];
        let second = vault.load(&mut next, Kind::Spaces, &skip, T0 + 1);
        assert_eq!(second.payload, Some(spaces(1)));
        assert_eq!(second.summary.source, Source::Generation);
    }

    #[test]
    fn a_write_interrupted_before_the_rename_keeps_the_previous_primary() {
        let (_t, vault) = temp("interrupted");
        let mut state = KindState::default();
        vault.load(&mut state, Kind::Spaces, &[], T0);
        vault.write(&mut state, Kind::Spaces, &spaces(2), "change", T0).unwrap();
        let faults = Faults { stop_before_rename: true, ..Faults::default() };
        assert!(vault.write_with(&mut state, Kind::Spaces, &spaces(9), "change", T0 + 1, faults).is_err());
        let temps = fs::read_dir(vault.dir()).unwrap().flatten().filter(|e| e.file_name().to_string_lossy().contains(".tmp-")).count();
        assert_eq!(temps, 1, "the crash left its temp file behind");
        let mut next = KindState::default();
        let load = vault.load(&mut next, Kind::Spaces, &[], T0 + 2);
        assert_eq!(load.payload, Some(spaces(2)));
        let temps = fs::read_dir(vault.dir()).unwrap().flatten().filter(|e| e.file_name().to_string_lossy().contains(".tmp-")).count();
        assert_eq!(temps, 0, "the next launch removes it");
    }

    #[test]
    fn a_read_back_mismatch_fails_the_write_and_keeps_the_previous_primary() {
        let (_t, vault) = temp("readback");
        let mut state = KindState::default();
        vault.load(&mut state, Kind::Spaces, &[], T0);
        vault.write(&mut state, Kind::Spaces, &spaces(2), "change", T0).unwrap();
        let faults = Faults { corrupt_temp: true, ..Faults::default() };
        let err = vault.write_with(&mut state, Kind::Spaces, &spaces(9), "change", T0 + 1, faults).unwrap_err();
        assert!(err.contains("did not read back intact"), "{err}");
        assert_eq!(state.last_error.as_deref(), Some(err.as_str()));
        let mut next = KindState::default();
        assert_eq!(vault.load(&mut next, Kind::Spaces, &[], T0 + 2).payload, Some(spaces(2)));
    }

    #[test]
    fn damage_after_the_rename_is_reported_and_the_generations_still_restore() {
        let (_t, vault) = temp("after-rename");
        let mut state = KindState::default();
        vault.load(&mut state, Kind::Spaces, &[], T0);
        vault.write(&mut state, Kind::Spaces, &spaces(2), "change", T0).unwrap();
        let faults = Faults { corrupt_after_rename: true, ..Faults::default() };
        assert!(vault.write_with(&mut state, Kind::Spaces, &spaces(3), "change", T0 + 1, faults).is_err());
        let mut next = KindState::default();
        let load = vault.load(&mut next, Kind::Spaces, &[], T0 + 2);
        assert_eq!(load.summary.source, Source::Generation);
        assert_eq!(load.payload, Some(spaces(2)));
    }

    #[test]
    fn a_file_from_a_newer_terax_is_kept_and_not_read() {
        let (_t, vault) = temp("newer");
        let mut state = KindState::default();
        vault.load(&mut state, Kind::Spaces, &[], T0);
        vault.write(&mut state, Kind::Spaces, &spaces(1), "change", T0).unwrap();
        let text = fs::read_to_string(vault.primary(Kind::Spaces)).unwrap().replace("\"version\":1", "\"version\":2");
        fs::write(vault.primary(Kind::Spaces), text).unwrap();
        let mut next = KindState::default();
        let load = vault.load(&mut next, Kind::Spaces, &[], T0 + 1);
        assert_eq!(load.payload, Some(spaces(1)));
        assert!(load.summary.rejected[0].reason.contains("newer Terax"));
        assert!(vault.data_dir.join(load.summary.quarantined.unwrap()).exists());
    }

    #[test]
    fn generations_rotate() {
        let (_t, vault) = temp("rotate");
        let mut state = KindState::default();
        vault.load(&mut state, Kind::Spaces, &[], T0);
        for i in 0..20u64 {
            vault.write(&mut state, Kind::Spaces, &spaces(i as usize), "change", T0 + i * GENERATION_EVERY_MS).unwrap();
        }
        let generations = vault.generations(Kind::Spaces);
        assert!(generations.len() <= 5 + 1, "{generations:?}");
        assert_eq!(generations[0].seq, 20);
    }

    #[test]
    fn imports_the_store_an_older_build_wrote_and_mirrors_it_back() {
        let (_t, vault) = temp("legacy");
        let legacy = json!({
            "spaces": [{ "id": "a", "name": "A" }],
            "activeId": "a",
            "state:a": { "tabs": [], "activeTabIndex": 0 }
        });
        fs::write(vault.legacy_path(Kind::Spaces), serde_json::to_vec(&legacy).unwrap()).unwrap();
        let mut state = KindState::default();
        let load = vault.load(&mut state, Kind::Spaces, &[], T0);
        assert_eq!(load.summary.source, Source::Legacy);
        assert_eq!(load.payload, Some(legacy.clone()));
        assert!(vault.data_dir.join(load.summary.legacy_backup.unwrap()).exists());

        let payload = json!({
            "schema": 1,
            "spaces": [{ "id": "a", "name": "A" }],
            "activeId": "a",
            "states": { "a": { "tabs": [], "activeTabIndex": 0 } }
        });
        vault.write(&mut state, Kind::Spaces, &payload, "change", T0 + 1).unwrap();
        let mirror: Value = serde_json::from_slice(&fs::read(vault.legacy_path(Kind::Spaces)).unwrap()).unwrap();
        assert_eq!(mirror["state:a"], legacy["state:a"]);
        assert_eq!(untouched_mirror_seq(&mirror), Some(1));

        // The vault wins over its own mirror on the next launch.
        let mut next = KindState::default();
        assert_eq!(vault.load(&mut next, Kind::Spaces, &[], T0 + 2).summary.source, Source::Primary);
    }

    #[test]
    fn a_store_an_older_build_changed_later_wins_over_the_vault() {
        let (_t, vault) = temp("downgrade");
        let mut state = KindState::default();
        vault.load(&mut state, Kind::Spaces, &[], T0);
        vault.write(&mut state, Kind::Spaces, &spaces(1), "change", 1_000).unwrap();
        // An older build rewrote the store after this one last saved.
        let older = json!({ "spaces": [{ "id": "b" }], "activeId": "b" });
        fs::write(vault.legacy_path(Kind::Spaces), serde_json::to_vec(&older).unwrap()).unwrap();
        let mut next = KindState::default();
        let load = vault.load(&mut next, Kind::Spaces, &[], T0);
        assert_eq!(load.summary.source, Source::Legacy);
        assert_eq!(load.payload, Some(older));
        // The vault's own state is kept as a launch generation all the same.
        assert!(load.summary.launch_generation.is_some());
    }

    #[test]
    fn the_old_agent_store_is_imported_once_and_moved_aside() {
        let (_t, vault) = temp("legacy-agents");
        let legacy = json!({ "snapshot": { "version": 1, "savedAt": 5, "sessions": [] } });
        fs::write(vault.legacy_path(Kind::Agents), serde_json::to_vec(&legacy).unwrap()).unwrap();
        let mut state = KindState::default();
        let load = vault.load(&mut state, Kind::Agents, &[], T0);
        assert_eq!(load.summary.source, Source::Legacy);
        assert_eq!(load.payload, Some(legacy));
        vault.write(&mut state, Kind::Agents, &json!({ "version": 1, "savedAt": 6, "sessions": [] }), "change", T0 + 1).unwrap();
        assert!(!vault.legacy_path(Kind::Agents).exists());
        let mut next = KindState::default();
        assert_eq!(vault.load(&mut next, Kind::Agents, &[], T0 + 2).summary.source, Source::Primary);
    }

    #[test]
    fn a_corrupt_legacy_store_is_reported() {
        let (_t, vault) = temp("legacy-corrupt");
        fs::write(vault.legacy_path(Kind::Spaces), b"{\"spaces\":[").unwrap();
        let mut state = KindState::default();
        let load = vault.load(&mut state, Kind::Spaces, &[], T0);
        assert_eq!(load.summary.source, Source::None);
        assert_eq!(load.summary.rejected[0].file, "terax-spaces.json");
        assert!(vault.legacy_path(Kind::Spaces).exists(), "never deleted");
    }

    #[test]
    fn a_first_write_without_a_load_still_lands_above_the_disk() {
        let (_t, vault) = temp("no-load");
        let mut state = KindState::default();
        vault.load(&mut state, Kind::Spaces, &[], T0);
        for i in 0..3 {
            vault.write(&mut state, Kind::Spaces, &spaces(i), "change", T0 + i as u64).unwrap();
        }
        let mut fresh = KindState::default();
        let report = vault.write(&mut fresh, Kind::Spaces, &spaces(7), "change", T0 + 10).unwrap();
        assert_eq!(report.seq, 4);
    }
}
