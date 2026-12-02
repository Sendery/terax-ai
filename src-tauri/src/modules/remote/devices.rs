//! Paired devices and the secrets that identify them. A device proves itself
//! twice: its tailcat client key at the tunnel, its token at the bridge. Only
//! the token's hash is stored.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{fs, path::Path};

pub const MAX_DEVICES: usize = 16;
const MAX_NAME_CHARS: usize = 48;
const TOKEN_HEX_CHARS: usize = 64;
const CLIENT_KEY_PREFIX: &str = "nodekey:";
const MAX_VERSION_CHARS: usize = 40;
const MAX_CLIENT_KIND_CHARS: usize = 32;

pub use super::DeviceKind;

fn fallback_name(kind: DeviceKind) -> &'static str {
    match kind {
        DeviceKind::Phone => "Phone",
        DeviceKind::Desktop => "Terax",
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Device {
    pub id: String,
    pub name: String,
    pub token_hash: String,
    pub client_key: String,
    pub created_at_ms: u64,
    #[serde(default)]
    pub last_seen_at_ms: u64,
    /// Whether the device may type into terminals and move focus. A stored
    /// entry without the field is read-only rather than trusted.
    #[serde(default)]
    pub write: bool,
    /// Stores written before desktops could pair hold phones only, so a
    /// missing field reads as one.
    #[serde(default)]
    pub kind: DeviceKind,
    /// The app version the device last reported, at pairing or in its hello.
    /// Absent for stores and clients older than the version exchange.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub app_version: Option<String>,
}

#[derive(Debug, Default, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Config {
    #[serde(default)]
    pub enabled: bool,
    /// How this instance names itself to a phone, set when a pairing starts.
    #[serde(default)]
    pub desktop_name: String,
    #[serde(default)]
    pub devices: Vec<Device>,
}

pub fn load(path: &Path) -> Config {
    let Ok(bytes) = fs::read(path) else {
        return Config::default();
    };
    match serde_json::from_slice::<Config>(&bytes) {
        Ok(mut config) => {
            config
                .devices
                .retain(|d| valid_client_key(&d.client_key) && is_hex(&d.token_hash, 64));
            config.devices.truncate(MAX_DEVICES);
            config
        }
        Err(err) => {
            log::warn!("remote: ignoring unreadable device store: {err}");
            Config::default()
        }
    }
}

pub fn save(path: &Path, config: &Config) -> Result<(), String> {
    let bytes = serde_json::to_vec_pretty(config).map_err(|e| e.to_string())?;
    let tmp = path.with_extension(format!("json.tmp.{}", std::process::id()));
    fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&tmp, fs::Permissions::from_mode(0o600));
    }
    fs::rename(&tmp, path).map_err(|e| e.to_string())
}

pub fn random_hex(bytes: usize) -> Result<String, String> {
    let mut buf = vec![0_u8; bytes];
    getrandom::fill(&mut buf).map_err(|e| format!("Could not read system randomness: {e}"))?;
    Ok(buf.iter().map(|b| format!("{b:02x}")).collect())
}

fn is_hex(value: &str, len: usize) -> bool {
    value.len() == len && value.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

pub fn hash_token(token: &str) -> String {
    Sha256::digest(token.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// Compares without stopping at the first difference, so timing does not say
/// how much of a guess was right.
pub fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    a.iter().zip(b).fold(0_u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

pub fn valid_client_key(key: &str) -> bool {
    key.strip_prefix(CLIENT_KEY_PREFIX)
        .is_some_and(|hex| is_hex(hex, 64))
}

pub fn find_by_token(devices: &[Device], token: &str) -> Option<usize> {
    if !is_hex(token, TOKEN_HEX_CHARS) {
        return None;
    }
    let hash = hash_token(token);
    let mut found = None;
    for (index, device) in devices.iter().enumerate() {
        if constant_time_eq(device.token_hash.as_bytes(), hash.as_bytes()) {
            found = Some(index);
        }
    }
    found
}

pub fn sanitize_name(raw: &str, fallback: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    let collapsed = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
    let name: String = collapsed.chars().take(MAX_NAME_CHARS).collect();
    if name.is_empty() {
        fallback.to_string()
    } else {
        name
    }
}

/// A version as a client reports it (`0.9.0-dev.33`), or `None` when it is
/// not one: it is shown in Settings, so only a short run of version
/// characters is kept.
pub fn sanitize_version(raw: &str) -> Option<String> {
    let value = raw.trim();
    let value = value.strip_prefix('v').unwrap_or(value);
    let valid = !value.is_empty()
        && value.len() <= MAX_VERSION_CHARS
        && value.starts_with(|c: char| c.is_ascii_digit())
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'+'));
    valid.then(|| value.to_string())
}

/// The `X-Terax-Client` header, `<kind>/<version>` (`companion-android/0.9.0-dev.33`,
/// `desktop/0.9.0-dev.33`): the client's kind and its version, or `None`.
pub fn parse_client_header(value: &str) -> Option<(String, String)> {
    let (kind, version) = value.trim().split_once('/')?;
    let kind_ok = !kind.is_empty()
        && kind.len() <= MAX_CLIENT_KIND_CHARS
        && kind
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-');
    if !kind_ok {
        return None;
    }
    Some((kind.to_string(), sanitize_version(version)?))
}

/// Records the version a device reported; answers whether it changed.
pub fn record_version(config: &mut Config, device_id: &str, version: &str) -> bool {
    let Some(device) = config.devices.iter_mut().find(|d| d.id == device_id) else {
        return false;
    };
    if device.app_version.as_deref() == Some(version) {
        return false;
    }
    device.app_version = Some(version.to_string());
    true
}

/// The value of tailcat's `--allow`: the paired client keys, or `none` so an
/// instance with no devices admits nobody rather than everybody.
pub fn allow_arg(devices: &[Device]) -> String {
    if devices.is_empty() {
        return "none".to_string();
    }
    devices
        .iter()
        .map(|d| d.client_key.as_str())
        .collect::<Vec<_>>()
        .join(",")
}

/// Adds a device and returns it with the token that is shown to it once. A
/// phone that pairs again replaces its previous entry.
pub fn enroll(
    config: &mut Config,
    name: &str,
    client_key: &str,
    kind: DeviceKind,
    app_version: Option<String>,
    now_ms: u64,
) -> Result<(Device, String), String> {
    if !valid_client_key(client_key) {
        return Err("The device key is not a tailcat client key".to_string());
    }
    config.devices.retain(|d| d.client_key != client_key);
    if config.devices.len() >= MAX_DEVICES {
        return Err(format!("At most {MAX_DEVICES} devices can be paired"));
    }
    let token = random_hex(TOKEN_HEX_CHARS / 2)?;
    let device = Device {
        id: random_hex(8)?,
        name: sanitize_name(name, fallback_name(kind)),
        token_hash: hash_token(&token),
        client_key: client_key.to_string(),
        created_at_ms: now_ms,
        last_seen_at_ms: now_ms,
        write: true,
        kind,
        app_version,
    };
    config.devices.push(device.clone());
    Ok((device, token))
}

#[cfg(test)]
mod tests {
    use super::*;

    const KEY_A: &str = "nodekey:cfb6bfa77a0654d7450947fd6acef17d2cd848da1d30b2540b13dac272ddfd16";
    const KEY_B: &str = "nodekey:9c8d2e6728da80a1dd37e275a82595b42d9a838610bc53f74a7670d1610f2e34";

    #[test]
    fn an_empty_store_allows_no_client() {
        assert_eq!(allow_arg(&[]), "none");
    }

    #[test]
    fn enrolled_devices_are_listed_for_the_tunnel() {
        let mut config = Config::default();
        enroll(&mut config, "Pixel", KEY_A, DeviceKind::Phone, None, 1).expect("first");
        enroll(&mut config, "Tablet", KEY_B, DeviceKind::Phone, None, 2).expect("second");

        assert_eq!(allow_arg(&config.devices), format!("{KEY_A},{KEY_B}"));
    }

    #[test]
    fn the_token_is_found_by_its_hash_only() {
        let mut config = Config::default();
        let (device, token) = enroll(&mut config, "Pixel", KEY_A, DeviceKind::Phone, None, 1).expect("enroll");

        assert_ne!(device.token_hash, token);
        assert_eq!(find_by_token(&config.devices, &token), Some(0));
        assert_eq!(find_by_token(&config.devices, &device.token_hash), None);
        assert_eq!(find_by_token(&config.devices, "not-a-token"), None);
        assert_eq!(find_by_token(&config.devices, &"0".repeat(64)), None);
    }

    #[test]
    fn pairing_again_replaces_the_same_phone() {
        let mut config = Config::default();
        let (_, old) = enroll(&mut config, "Pixel", KEY_A, DeviceKind::Phone, None, 1).expect("first");
        let (_, new) = enroll(&mut config, "Pixel", KEY_A, DeviceKind::Phone, None, 2).expect("again");

        assert_eq!(config.devices.len(), 1);
        assert_eq!(find_by_token(&config.devices, &old), None);
        assert_eq!(find_by_token(&config.devices, &new), Some(0));
    }

    #[test]
    fn refuses_a_key_that_is_not_a_client_key() {
        let mut config = Config::default();
        for key in ["", "nodekey:", "nodekey:XYZ", &KEY_A[8..], &KEY_A.to_uppercase(), "none"] {
            assert!(enroll(&mut config, "x", key, DeviceKind::Phone, None, 1).is_err(), "{key}");
        }
        assert!(config.devices.is_empty());
    }

    #[test]
    fn stops_at_the_device_cap() {
        let mut config = Config::default();
        for index in 0..MAX_DEVICES {
            let key = format!("nodekey:{:064x}", index + 1);
            enroll(&mut config, "d", &key, DeviceKind::Phone, None, 1).expect("under the cap");
        }
        assert!(enroll(&mut config, "d", KEY_A, DeviceKind::Phone, None, 1).is_err());
        assert_eq!(config.devices.len(), MAX_DEVICES);
    }

    #[test]
    fn names_are_bounded_and_carry_no_control_bytes() {
        assert_eq!(sanitize_name("  Pixel\n8\u{7}  Pro ", "Phone"), "Pixel 8 Pro");
        assert_eq!(sanitize_name("\u{1b}\n", "Phone"), "Phone");
        assert_eq!(sanitize_name(&"a".repeat(200), "Phone").chars().count(), 48);
    }

    #[test]
    fn a_desktop_pairs_as_a_desktop_and_old_stores_read_as_phones() {
        let mut config = Config::default();
        let (desktop, _) =
            enroll(&mut config, "", KEY_A, DeviceKind::Desktop, None, 1).expect("desktop");
        assert_eq!(desktop.kind, DeviceKind::Desktop);
        assert_eq!(desktop.name, "Terax");
        let stored = serde_json::to_value(&desktop).unwrap();
        assert_eq!(stored["kind"], "desktop");

        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("remote.json");
        std::fs::write(
            &path,
            format!(
                r#"{{"enabled":true,"devices":[{{"id":"a","name":"Pixel","tokenHash":"{}","clientKey":"{KEY_B}","createdAtMs":1,"write":true}}]}}"#,
                "0".repeat(64)
            ),
        )
        .expect("write");
        let loaded = load(&path);
        assert_eq!(loaded.devices.len(), 1);
        assert_eq!(loaded.devices[0].kind, DeviceKind::Phone);
    }

    #[test]
    fn versions_are_kept_only_when_they_look_like_versions() {
        assert_eq!(sanitize_version("0.9.0-dev.33").as_deref(), Some("0.9.0-dev.33"));
        assert_eq!(sanitize_version(" v1.2.3+build.4 ").as_deref(), Some("1.2.3+build.4"));
        for bad in ["", "v", "dev", "1.0 beta", "1.0\u{7}", "<b>1</b>", &"1".repeat(41)] {
            assert_eq!(sanitize_version(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn the_client_header_names_a_kind_and_a_version() {
        assert_eq!(
            parse_client_header("companion-android/0.9.0-dev.33"),
            Some(("companion-android".to_string(), "0.9.0-dev.33".to_string()))
        );
        assert_eq!(
            parse_client_header("desktop/0.9.0"),
            Some(("desktop".to_string(), "0.9.0".to_string()))
        );
        for bad in ["", "desktop", "/0.9.0", "Desktop/0.9.0", "desktop/", "desktop/x", "a b/1"] {
            assert_eq!(parse_client_header(bad), None, "{bad:?}");
        }
    }

    #[test]
    fn a_reported_version_is_stored_once_and_survives_a_round_trip() {
        let mut config = Config::default();
        let (device, _) =
            enroll(&mut config, "Pixel", KEY_A, DeviceKind::Phone, Some("0.9.0-dev.32".into()), 1)
                .expect("enroll");
        assert_eq!(config.devices[0].app_version.as_deref(), Some("0.9.0-dev.32"));
        assert!(record_version(&mut config, &device.id, "0.9.0-dev.33"));
        assert!(!record_version(&mut config, &device.id, "0.9.0-dev.33"));
        assert!(!record_version(&mut config, "missing", "0.9.0-dev.33"));

        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("remote.json");
        save(&path, &config).expect("save");
        assert_eq!(load(&path).devices[0].app_version.as_deref(), Some("0.9.0-dev.33"));
    }

    #[test]
    fn stores_without_versions_load_with_none() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("remote.json");
        std::fs::write(
            &path,
            format!(
                r#"{{"enabled":true,"devices":[{{"id":"a","name":"Pixel","tokenHash":"{}","clientKey":"{KEY_B}","createdAtMs":1,"write":true,"kind":"desktop"}}]}}"#,
                "0".repeat(64)
            ),
        )
        .expect("write");
        let loaded = load(&path);
        assert_eq!(loaded.devices.len(), 1);
        assert_eq!(loaded.devices[0].app_version, None);
        let stored = serde_json::to_value(&loaded.devices[0]).unwrap();
        assert!(stored.get("appVersion").is_none());
    }

    #[test]
    fn constant_time_eq_matches_only_equal_slices() {
        assert!(constant_time_eq(b"abc", b"abc"));
        assert!(!constant_time_eq(b"abc", b"abd"));
        assert!(!constant_time_eq(b"abc", b"abcd"));
    }

    #[test]
    fn a_store_survives_a_round_trip_and_drops_invalid_entries() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("remote.json");
        let mut config = Config { enabled: true, ..Config::default() };
        let (_, token) = enroll(&mut config, "Pixel", KEY_A, DeviceKind::Phone, None, 7).expect("enroll");
        save(&path, &config).expect("save");
        assert_eq!(load(&path), config);
        assert_eq!(find_by_token(&load(&path).devices, &token), Some(0));

        std::fs::write(
            &path,
            br#"{"enabled":true,"devices":[{"id":"a","name":"x","tokenHash":"short","clientKey":"nodekey:zz","createdAtMs":1}]}"#,
        )
        .expect("write");
        let loaded = load(&path);
        assert!(loaded.enabled);
        assert!(loaded.devices.is_empty());

        std::fs::write(&path, b"not json").expect("write");
        assert_eq!(load(&path), Config::default());
    }
}
