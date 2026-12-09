//! Closed engine and model catalogue.
//!
//! Adding an engine or a model is a code change here plus a matching change in
//! the Python sidecar and the frontend list; nothing is derived from user input.

use std::str::FromStr;

use serde::{Deserialize, Serialize};

/// Bumped whenever an engine's pins change, so an installed venv can be
/// recognised as stale without reinstalling to find out.
pub const KOKORO_SPEC_VERSION: u32 = 1;
pub const CHATTERBOX_SPEC_VERSION: u32 = 2;
pub const POCKET_SPEC_VERSION: u32 = 1;
pub const OMNIVOICE_SPEC_VERSION: u32 = 1;
pub const ZONOS3_SPEC_VERSION: u32 = 1;
pub const RUMBLE_SPEC_VERSION: u32 = 1;
pub const COHERE_SPEC_VERSION: u32 = 1;
pub const ISOLATOR_SPEC_VERSION: u32 = 1;

/// The interpreter every engine gets unless it needs a newer one.
pub const PYTHON_VERSION: &str = "3.11";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Engine {
    Kokoro,
    Chatterbox,
    Pocket,
    Omnivoice,
    Zonos3,
    /// Speech to text: Reson8's Rumble-2-Flash, the Light dictation tier.
    Rumble,
    /// Speech to text: Cohere Transcribe 2, in a Light (Nano) and a Medium
    /// size, on transformers newer than Rumble's.
    Cohere,
    /// Audio cleanup: Inworld's Voice Isolator, for dictation input, reading
    /// output and voice samples.
    Isolator,
}

/// What an engine does: read text aloud, or turn speech into text.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EngineKind {
    Speech,
    Transcription,
    Cleanup,
}

impl Engine {
    /// Every engine, for the loops that must not miss one (purge, sizes,
    /// kill on exit).
    pub const ALL: [Engine; 8] = [
        Engine::Kokoro,
        Engine::Chatterbox,
        Engine::Pocket,
        Engine::Omnivoice,
        Engine::Zonos3,
        Engine::Rumble,
        Engine::Cohere,
        Engine::Isolator,
    ];

    /// The engines that read aloud; every voice list is built from these.
    pub const SPEECH: [Engine; 5] = [
        Engine::Kokoro,
        Engine::Chatterbox,
        Engine::Pocket,
        Engine::Omnivoice,
        Engine::Zonos3,
    ];

    /// The engines that transcribe dictation.
    pub const TRANSCRIPTION: [Engine; 2] = [Engine::Rumble, Engine::Cohere];

    /// The engines that clean audio for the other two.
    pub const CLEANUP: [Engine; 1] = [Engine::Isolator];

    pub fn kind(self) -> EngineKind {
        match self {
            Engine::Rumble | Engine::Cohere => EngineKind::Transcription,
            Engine::Isolator => EngineKind::Cleanup,
            _ => EngineKind::Speech,
        }
    }

    pub fn id(self) -> &'static str {
        match self {
            Engine::Kokoro => "kokoro",
            Engine::Chatterbox => "chatterbox",
            Engine::Pocket => "pocket",
            Engine::Omnivoice => "omnivoice",
            Engine::Zonos3 => "zonos3",
            Engine::Rumble => "rumble",
            Engine::Cohere => "cohere",
            Engine::Isolator => "isolator",
        }
    }

    pub fn spec_version(self) -> u32 {
        match self {
            Engine::Kokoro => KOKORO_SPEC_VERSION,
            Engine::Chatterbox => CHATTERBOX_SPEC_VERSION,
            Engine::Pocket => POCKET_SPEC_VERSION,
            Engine::Omnivoice => OMNIVOICE_SPEC_VERSION,
            Engine::Zonos3 => ZONOS3_SPEC_VERSION,
            Engine::Rumble => RUMBLE_SPEC_VERSION,
            Engine::Cohere => COHERE_SPEC_VERSION,
            Engine::Isolator => ISOLATOR_SPEC_VERSION,
        }
    }

    /// ZONOS3's packages declare `requires-python >= 3.12`; the rest keep the
    /// interpreter their pins were verified against.
    pub fn python_version(self) -> &'static str {
        match self {
            Engine::Zonos3 => "3.12",
            _ => PYTHON_VERSION,
        }
    }

    /// The model an "Install" from Settings downloads along with the engine:
    /// the one that speaks the most languages, or for Cohere the smaller size.
    pub fn default_model(self) -> Model {
        match self {
            Engine::Kokoro => Model::Kokoro82m,
            Engine::Chatterbox => Model::ChatterboxMultilingual,
            Engine::Pocket => Model::PocketTts,
            Engine::Omnivoice => Model::Omnivoice,
            Engine::Zonos3 => Model::Zonos3Mini,
            Engine::Rumble => Model::Rumble2Flash,
            Engine::Cohere => Model::CohereTranscribe2Nano,
            Engine::Isolator => Model::VoiceIsolatorV1,
        }
    }

    pub fn requirements_file_name(self) -> &'static str {
        match self {
            Engine::Kokoro => "requirements-kokoro.txt",
            Engine::Chatterbox => "requirements-chatterbox.txt",
            Engine::Pocket => "requirements-pocket.txt",
            Engine::Omnivoice => "requirements-omnivoice.txt",
            Engine::Zonos3 => "requirements-zonos3.txt",
            Engine::Rumble => "requirements-rumble.txt",
            Engine::Cohere => "requirements-cohere.txt",
            Engine::Isolator => "requirements-isolator.txt",
        }
    }

    /// Packages left out of the resolution. OmniVoice declares its Gradio demo
    /// and training stack as hard dependencies; inference never imports them,
    /// and excluding them saves about a gigabyte.
    pub fn excludes_file_name(self) -> Option<&'static str> {
        match self {
            Engine::Omnivoice => Some("excludes-omnivoice.txt"),
            _ => None,
        }
    }

    pub fn excludes(self) -> Option<&'static str> {
        let name = self.excludes_file_name()?;
        SERVER_FILES
            .iter()
            .find(|file| file.rel == name)
            .map(|file| file.body)
    }

    /// The embedded requirements file, so the pins recorded in `state.json`
    /// cannot drift from the ones actually installed.
    pub fn requirements(self) -> &'static str {
        let name = self.requirements_file_name();
        SERVER_FILES
            .iter()
            .find(|file| file.rel == name)
            .map(|file| file.body)
            .unwrap_or("")
    }

    pub fn pins(self) -> Vec<String> {
        parse_pins(self.requirements())
    }
}

/// Requirement lines, without blanks, comments or pip options. A trailing
/// comment is stripped only when it follows whitespace, because a `#` inside a
/// direct-reference URL is a fragment.
pub fn parse_pins(text: &str) -> Vec<String> {
    text.lines()
        .filter_map(|line| {
            let line = match line.split_once(" #") {
                Some((head, _)) => head,
                None => line,
            };
            let line = line.trim();
            if line.is_empty() || line.starts_with('#') || line.starts_with('-') {
                None
            } else {
                Some(line.to_string())
            }
        })
        .collect()
}

impl FromStr for Engine {
    type Err = String;

    fn from_str(value: &str) -> Result<Self, Self::Err> {
        match value {
            "kokoro" => Ok(Engine::Kokoro),
            "chatterbox" => Ok(Engine::Chatterbox),
            "pocket" => Ok(Engine::Pocket),
            "omnivoice" => Ok(Engine::Omnivoice),
            "zonos3" => Ok(Engine::Zonos3),
            "rumble" => Ok(Engine::Rumble),
            "cohere" => Ok(Engine::Cohere),
            "isolator" => Ok(Engine::Isolator),
            other => Err(format!("unknown tts engine: {other}")),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
pub enum Model {
    #[serde(rename = "kokoro-82m")]
    Kokoro82m,
    #[serde(rename = "chatterbox-multilingual")]
    ChatterboxMultilingual,
    #[serde(rename = "chatterbox-turbo")]
    ChatterboxTurbo,
    #[serde(rename = "chatterbox-nano")]
    ChatterboxNano,
    #[serde(rename = "pocket-tts")]
    PocketTts,
    #[serde(rename = "omnivoice")]
    Omnivoice,
    #[serde(rename = "zonos3-mini")]
    Zonos3Mini,
    #[serde(rename = "rumble-2-flash")]
    Rumble2Flash,
    #[serde(rename = "cohere-transcribe-2-nano")]
    CohereTranscribe2Nano,
    #[serde(rename = "cohere-transcribe-2")]
    CohereTranscribe2,
    #[serde(rename = "voice-isolator-v1")]
    VoiceIsolatorV1,
}

impl Model {
    pub const ALL: [Model; 11] = [
        Model::Kokoro82m,
        Model::ChatterboxMultilingual,
        Model::ChatterboxTurbo,
        Model::ChatterboxNano,
        Model::PocketTts,
        Model::Omnivoice,
        Model::Zonos3Mini,
        Model::Rumble2Flash,
        Model::CohereTranscribe2Nano,
        Model::CohereTranscribe2,
        Model::VoiceIsolatorV1,
    ];

    pub fn id(self) -> &'static str {
        match self {
            Model::Kokoro82m => "kokoro-82m",
            Model::ChatterboxMultilingual => "chatterbox-multilingual",
            Model::ChatterboxTurbo => "chatterbox-turbo",
            Model::ChatterboxNano => "chatterbox-nano",
            Model::PocketTts => "pocket-tts",
            Model::Omnivoice => "omnivoice",
            Model::Zonos3Mini => "zonos3-mini",
            Model::Rumble2Flash => "rumble-2-flash",
            Model::CohereTranscribe2Nano => "cohere-transcribe-2-nano",
            Model::CohereTranscribe2 => "cohere-transcribe-2",
            Model::VoiceIsolatorV1 => "voice-isolator-v1",
        }
    }

    pub fn engine(self) -> Engine {
        engine_of(self)
    }

    pub fn hf_repo(self) -> &'static str {
        match self {
            Model::Kokoro82m => "hexgrad/Kokoro-82M",
            Model::ChatterboxMultilingual => "ResembleAI/chatterbox",
            Model::ChatterboxTurbo => "ResembleAI/chatterbox-turbo",
            Model::ChatterboxNano => "ResembleAI/chatterbox-nano",
            // The voice-cloning weights are gated behind a Hugging Face login;
            // this repo carries the same models with the preset voices only.
            Model::PocketTts => "kyutai/pocket-tts-without-voice-cloning",
            Model::Omnivoice => "k2-fsa/OmniVoice",
            Model::Zonos3Mini => "Zyphra/ZONOS3-Mini",
            Model::Rumble2Flash => "Reson8/Rumble-2-Flash",
            Model::CohereTranscribe2Nano => "CohereLabs/cohere-transcribe-2.0-nano",
            Model::CohereTranscribe2 => "CohereLabs/cohere-transcribe-2.0",
            Model::VoiceIsolatorV1 => "inworld/voice-isolator",
        }
    }

    /// The directory `huggingface_hub` creates for the repo inside its hub cache.
    pub fn hf_dir_name(self) -> &'static str {
        match self {
            Model::Kokoro82m => "models--hexgrad--Kokoro-82M",
            Model::ChatterboxMultilingual => "models--ResembleAI--chatterbox",
            Model::ChatterboxTurbo => "models--ResembleAI--chatterbox-turbo",
            Model::ChatterboxNano => "models--ResembleAI--chatterbox-nano",
            Model::PocketTts => "models--kyutai--pocket-tts-without-voice-cloning",
            Model::Omnivoice => "models--k2-fsa--OmniVoice",
            Model::Zonos3Mini => "models--Zyphra--ZONOS3-Mini",
            Model::Rumble2Flash => "models--Reson8--Rumble-2-Flash",
            Model::CohereTranscribe2Nano => "models--CohereLabs--cohere-transcribe-2.0-nano",
            Model::CohereTranscribe2 => "models--CohereLabs--cohere-transcribe-2.0",
            Model::VoiceIsolatorV1 => "models--inworld--voice-isolator",
        }
    }
}

pub fn engine_of(model: Model) -> Engine {
    match model {
        Model::Kokoro82m => Engine::Kokoro,
        Model::ChatterboxMultilingual | Model::ChatterboxTurbo | Model::ChatterboxNano => {
            Engine::Chatterbox
        }
        Model::PocketTts => Engine::Pocket,
        Model::Omnivoice => Engine::Omnivoice,
        Model::Zonos3Mini => Engine::Zonos3,
        Model::Rumble2Flash => Engine::Rumble,
        Model::CohereTranscribe2Nano | Model::CohereTranscribe2 => Engine::Cohere,
        Model::VoiceIsolatorV1 => Engine::Isolator,
    }
}

impl FromStr for Model {
    type Err = String;

    fn from_str(value: &str) -> Result<Self, Self::Err> {
        match value {
            "kokoro-82m" => Ok(Model::Kokoro82m),
            "chatterbox-multilingual" => Ok(Model::ChatterboxMultilingual),
            "chatterbox-turbo" => Ok(Model::ChatterboxTurbo),
            "chatterbox-nano" => Ok(Model::ChatterboxNano),
            "pocket-tts" => Ok(Model::PocketTts),
            "omnivoice" => Ok(Model::Omnivoice),
            "zonos3-mini" => Ok(Model::Zonos3Mini),
            "rumble-2-flash" => Ok(Model::Rumble2Flash),
            "cohere-transcribe-2-nano" => Ok(Model::CohereTranscribe2Nano),
            "cohere-transcribe-2" => Ok(Model::CohereTranscribe2),
            "voice-isolator-v1" => Ok(Model::VoiceIsolatorV1),
            other => Err(format!("unknown tts model: {other}")),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Device {
    #[default]
    Auto,
    Cpu,
    Mps,
    Cuda,
}

impl Device {
    pub fn id(self) -> &'static str {
        match self {
            Device::Auto => "auto",
            Device::Cpu => "cpu",
            Device::Mps => "mps",
            Device::Cuda => "cuda",
        }
    }
}

impl FromStr for Device {
    type Err = String;

    fn from_str(value: &str) -> Result<Self, Self::Err> {
        match value {
            "auto" => Ok(Device::Auto),
            "cpu" => Ok(Device::Cpu),
            "mps" => Ok(Device::Mps),
            "cuda" => Ok(Device::Cuda),
            other => Err(format!("unknown tts device: {other}")),
        }
    }
}

/// One embedded sidecar source file, written into `server/` at engine install.
pub struct EmbeddedFile {
    pub rel: &'static str,
    pub body: &'static str,
}

pub const SERVER_FILES: &[EmbeddedFile] = &[
    EmbeddedFile {
        rel: "server.py",
        body: include_str!("../../../resources/tts/server.py"),
    },
    EmbeddedFile {
        rel: "download.py",
        body: include_str!("../../../resources/tts/download.py"),
    },
    EmbeddedFile {
        rel: "engines/__init__.py",
        body: include_str!("../../../resources/tts/engines/__init__.py"),
    },
    EmbeddedFile {
        rel: "engines/base.py",
        body: include_str!("../../../resources/tts/engines/base.py"),
    },
    EmbeddedFile {
        rel: "engines/fake.py",
        body: include_str!("../../../resources/tts/engines/fake.py"),
    },
    EmbeddedFile {
        rel: "engines/kokoro.py",
        body: include_str!("../../../resources/tts/engines/kokoro.py"),
    },
    EmbeddedFile {
        rel: "engines/chatterbox.py",
        body: include_str!("../../../resources/tts/engines/chatterbox.py"),
    },
    EmbeddedFile {
        rel: "engines/plan.py",
        body: include_str!("../../../resources/tts/engines/plan.py"),
    },
    EmbeddedFile {
        rel: "engines/pocket.py",
        body: include_str!("../../../resources/tts/engines/pocket.py"),
    },
    EmbeddedFile {
        rel: "engines/omnivoice.py",
        body: include_str!("../../../resources/tts/engines/omnivoice.py"),
    },
    EmbeddedFile {
        rel: "engines/zonos3.py",
        body: include_str!("../../../resources/tts/engines/zonos3.py"),
    },
    EmbeddedFile {
        rel: "requirements-pocket.txt",
        body: include_str!("../../../resources/tts/requirements-pocket.txt"),
    },
    EmbeddedFile {
        rel: "requirements-omnivoice.txt",
        body: include_str!("../../../resources/tts/requirements-omnivoice.txt"),
    },
    EmbeddedFile {
        rel: "excludes-omnivoice.txt",
        body: include_str!("../../../resources/tts/excludes-omnivoice.txt"),
    },
    EmbeddedFile {
        rel: "requirements-zonos3.txt",
        body: include_str!("../../../resources/tts/requirements-zonos3.txt"),
    },
    EmbeddedFile {
        rel: "engines/fake_stt.py",
        body: include_str!("../../../resources/tts/engines/fake_stt.py"),
    },
    EmbeddedFile {
        rel: "engines/rumble.py",
        body: include_str!("../../../resources/tts/engines/rumble.py"),
    },
    EmbeddedFile {
        rel: "engines/cohere.py",
        body: include_str!("../../../resources/tts/engines/cohere.py"),
    },
    EmbeddedFile {
        rel: "requirements-cohere.txt",
        body: include_str!("../../../resources/tts/requirements-cohere.txt"),
    },
    EmbeddedFile {
        rel: "engines/isolator.py",
        body: include_str!("../../../resources/tts/engines/isolator.py"),
    },
    EmbeddedFile {
        rel: "engines/fake_isolator.py",
        body: include_str!("../../../resources/tts/engines/fake_isolator.py"),
    },
    EmbeddedFile {
        rel: "requirements-isolator.txt",
        body: include_str!("../../../resources/tts/requirements-isolator.txt"),
    },
    EmbeddedFile {
        rel: "requirements-rumble.txt",
        body: include_str!("../../../resources/tts/requirements-rumble.txt"),
    },
    EmbeddedFile {
        rel: "requirements-kokoro.txt",
        body: include_str!("../../../resources/tts/requirements-kokoro.txt"),
    },
    EmbeddedFile {
        rel: "requirements-chatterbox.txt",
        body: include_str!("../../../resources/tts/requirements-chatterbox.txt"),
    },
];

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn engine_ids_round_trip_and_reject_anything_else() {
        for engine in Engine::ALL {
            assert_eq!(Engine::from_str(engine.id()), Ok(engine));
        }
        for bad in [
            "",
            "Kokoro",
            "kokoro ",
            "kokoro-82m",
            "piper",
            "../kokoro",
            "kokoro\n",
        ] {
            assert!(Engine::from_str(bad).is_err(), "{bad} must be rejected");
        }
    }

    #[test]
    fn model_ids_round_trip_and_reject_anything_else() {
        for model in Model::ALL {
            assert_eq!(Model::from_str(model.id()), Ok(model));
        }
        for bad in [
            "",
            "kokoro",
            "kokoro82m",
            "Kokoro-82M",
            "chatterbox",
            "chatterbox-mini",
            "kokoro-82m ",
        ] {
            assert!(Model::from_str(bad).is_err(), "{bad} must be rejected");
        }
    }

    #[test]
    fn every_engine_installs_one_of_its_own_models_by_default() {
        for engine in Engine::ALL {
            assert_eq!(engine.default_model().engine(), engine, "{engine:?}");
        }
        assert_eq!(
            Engine::Chatterbox.default_model(),
            Model::ChatterboxMultilingual
        );
    }

    #[test]
    fn engine_of_maps_every_model() {
        assert_eq!(engine_of(Model::Kokoro82m), Engine::Kokoro);
        assert_eq!(engine_of(Model::ChatterboxMultilingual), Engine::Chatterbox);
        assert_eq!(engine_of(Model::ChatterboxTurbo), Engine::Chatterbox);
        assert_eq!(engine_of(Model::ChatterboxNano), Engine::Chatterbox);
        for model in Model::ALL {
            assert_eq!(model.engine(), engine_of(model));
        }
    }

    #[test]
    fn speech_transcription_and_cleanup_split_every_engine_exactly_once() {
        let mut seen: Vec<Engine> = Engine::SPEECH
            .into_iter()
            .chain(Engine::TRANSCRIPTION)
            .chain(Engine::CLEANUP)
            .collect();
        for engine in Engine::CLEANUP {
            assert_eq!(engine.kind(), EngineKind::Cleanup, "{engine:?}");
        }
        assert_eq!(Engine::Isolator.default_model(), Model::VoiceIsolatorV1);
        assert_eq!(Model::VoiceIsolatorV1.hf_repo(), "inworld/voice-isolator");
        assert_eq!(
            serde_json::to_string(&EngineKind::Cleanup).unwrap(),
            "\"cleanup\""
        );
        for engine in Engine::SPEECH {
            assert_eq!(engine.kind(), EngineKind::Speech, "{engine:?}");
        }
        for engine in Engine::TRANSCRIPTION {
            assert_eq!(engine.kind(), EngineKind::Transcription, "{engine:?}");
        }
        seen.sort();
        let mut all = Engine::ALL.to_vec();
        all.sort();
        assert_eq!(seen, all);
        assert_eq!(Engine::Rumble.default_model(), Model::Rumble2Flash);
        assert_eq!(Model::Rumble2Flash.hf_repo(), "Reson8/Rumble-2-Flash");
        assert_eq!(Engine::Cohere.kind(), EngineKind::Transcription);
        assert_eq!(Engine::Cohere.default_model(), Model::CohereTranscribe2Nano);
        assert_eq!(
            serde_json::to_string(&EngineKind::Transcription).unwrap(),
            "\"transcription\""
        );
    }

    #[test]
    fn both_cohere_sizes_share_one_engine_with_its_own_venv() {
        assert_eq!(engine_of(Model::CohereTranscribe2Nano), Engine::Cohere);
        assert_eq!(engine_of(Model::CohereTranscribe2), Engine::Cohere);
        assert_eq!(
            Model::CohereTranscribe2.hf_repo(),
            "CohereLabs/cohere-transcribe-2.0"
        );
        assert_eq!(
            Model::from_str("cohere-transcribe-2-nano"),
            Ok(Model::CohereTranscribe2Nano)
        );
        for bad in ["cohere", "cohere-transcribe-2.0", "transcribe-2", "cohere-transcribe-2 "] {
            assert!(Model::from_str(bad).is_err(), "{bad} must be rejected");
        }
        let pins = Engine::Cohere.pins();
        assert!(pins.contains(&"transformers==5.27.0".to_string()), "{pins:?}");
        assert!(
            Engine::Rumble
                .pins()
                .contains(&"transformers==5.24.0".to_string()),
            "Rumble keeps the pins it was verified with"
        );
        assert_ne!(
            Engine::Cohere.requirements_file_name(),
            Engine::Rumble.requirements_file_name()
        );
        assert!(SERVER_FILES.iter().any(|f| f.rel == "engines/cohere.py"));
    }

    #[test]
    fn hf_dir_name_matches_the_repo() {
        for model in Model::ALL {
            let (org, name) = model.hf_repo().split_once('/').expect("repo has an org");
            assert_eq!(model.hf_dir_name(), format!("models--{org}--{name}"));
        }
    }

    #[test]
    fn serde_uses_the_wire_ids() {
        assert_eq!(
            serde_json::to_string(&Model::Kokoro82m).unwrap(),
            "\"kokoro-82m\""
        );
        assert_eq!(
            serde_json::to_string(&Engine::Chatterbox).unwrap(),
            "\"chatterbox\""
        );
        assert_eq!(
            serde_json::from_str::<Model>("\"chatterbox-nano\"").unwrap(),
            Model::ChatterboxNano
        );
        assert!(serde_json::from_str::<Model>("\"kokoro\"").is_err());
        assert!(serde_json::from_str::<Engine>("\"whisper\"").is_err());
        assert_eq!(
            serde_json::from_str::<Device>("\"mps\"").unwrap(),
            Device::Mps
        );
        assert!(serde_json::from_str::<Device>("\"metal\"").is_err());
    }

    #[test]
    fn every_engine_has_a_requirements_file_among_the_embedded_sources() {
        for engine in Engine::ALL {
            let name = engine.requirements_file_name();
            assert!(
                SERVER_FILES.iter().any(|f| f.rel == name),
                "{name} must be embedded"
            );
            assert!(!engine.requirements().is_empty());
            assert!(!engine.pins().is_empty());
        }
    }

    #[test]
    fn pins_come_from_the_requirements_file_that_is_actually_installed() {
        let kokoro = Engine::Kokoro.pins();
        assert!(kokoro.contains(&"kokoro==0.9.4".to_string()), "{kokoro:?}");
        assert!(kokoro.contains(&"torch==2.6.0".to_string()), "{kokoro:?}");
        let chatterbox = Engine::Chatterbox.pins();
        // A source archive rather than a release: the published 0.1.7 predates
        // the v3 weights and the turbo models this engine's adapter loads.
        let archive = chatterbox
            .iter()
            .find(|pin| pin.starts_with("chatterbox-tts @ "))
            .unwrap_or_else(|| panic!("{chatterbox:?}"));
        assert!(
            archive.contains("resemble-ai/chatterbox/archive/"),
            "{archive}"
        );
        assert!(archive.ends_with(".tar.gz"), "{archive}");
        assert!(
            !chatterbox
                .iter()
                .any(|pin| pin.starts_with("huggingface_hub==0.35")),
            "the 0.35 line cannot satisfy transformers 5.x: {chatterbox:?}"
        );
        for engine in Engine::ALL {
            for pin in engine.pins() {
                assert!(!pin.is_empty());
                assert!(!pin.starts_with('#'), "{pin}");
                assert_eq!(pin, pin.trim());
            }
        }
    }

    #[test]
    fn pin_parsing_drops_noise_and_keeps_direct_references_intact() {
        let parsed = parse_pins(
            "# a comment\n\n  torch==2.6.0  \nnumpy<2.0 # trailing\n--index-url https://x\n-r other.txt\npkg @ https://host/p.whl#sha256=abc\n",
        );
        assert_eq!(
            parsed,
            vec![
                "torch==2.6.0".to_string(),
                "numpy<2.0".to_string(),
                "pkg @ https://host/p.whl#sha256=abc".to_string(),
            ]
        );
        assert!(parse_pins("").is_empty());
        assert!(parse_pins("# only comments\n\n").is_empty());
    }
}
