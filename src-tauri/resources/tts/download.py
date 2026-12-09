#!/usr/bin/env python3
"""Download one model (or a whole engine's models) into the HF cache.

HF_HOME and HF_HUB_CACHE come from the parent process; this script never
sets them. Progress lines go to stdout as one JSON object per line.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from engines.base import (  # noqa: E402
    COHERE_MODELS,
    COHERE_REQUIRED_FILES,
    COHERE_WEIGHTS,
    ISOLATOR_REVISION,
    ISOLATOR_WEIGHTS,
    MODELS,
    POCKET_LANGUAGES,
    POCKET_PREFETCHED,
    POCKET_VOICES,
    model_info,
)

# File names verified against the HF repos; anything not listed is skipped.
ALLOW_PATTERNS = {
    "kokoro-82m": ("kokoro-v1_0.pth", "config.json", "voices/*.pt"),
    # Exactly what ChatterboxMultilingualTTS.from_local reads for t3_model="v3".
    # The repo also carries ve.safetensors and s3gen_v3.safetensors, which the
    # library never opens: listing those downloaded gigabytes the loader would
    # then re-fetch as ve.pt and s3gen.pt.
    "chatterbox-multilingual": (
        "t3_mtl23ls_v3.safetensors",
        "s3gen.pt",
        "ve.pt",
        "conds.pt",
        "grapheme_mtl_merged_expanded_v1.json",
        "Cangjie5_TC.json",
    ),
    "chatterbox-turbo": None,
    "chatterbox-nano": None,
    "omnivoice": (
        "*.json",
        "*.txt",
        "model.safetensors",
        "audio_tokenizer/*",
    ),
    # Only what reading aloud loads: the quantized backbone, the compact
    # decoder, the speaker encoder, the steering bundle and the default voices.
    # The raw-reference encoders (5.5 GB) and the editing weights stay out.
    "zonos3-mini": (
        "gguf/backbone-ptq.gguf",
        "gguf/zac-keep2.gguf",
        "gguf/spk-encoder.gguf",
        "gguf/steer.gguf",
        "gguf/voices/*",
        "gguf/voices/*/*",
    ),
    # Rumble-2-Flash: the bf16 weights, the processor and tokenizer files and
    # the chat template that carries the digits/filler/verbatim switches.
    "rumble-2-flash": ("*.json", "*.jinja", "*.txt", "model.safetensors"),
    # The offline checkpoint only; the realtime one is a separate 230 MB.
    "voice-isolator-v1": (ISOLATOR_WEIGHTS, "LICENSE", "NOTICE"),
}
ALLOW_PATTERNS.update({model: COHERE_REQUIRED_FILES for model in COHERE_MODELS})
# Models fetched at one commit, so the engine finds them without the network.
REVISIONS = {"voice-isolator-v1": ISOLATOR_REVISION}
REVISIONS.update({model: pinned["revision"] for model, pinned in COHERE_MODELS.items()})
# Files whose content is checked after the download, by sha256.
CHECKSUMS = {model: {COHERE_WEIGHTS: pinned["sha256"]} for model, pinned in COHERE_MODELS.items()}
IGNORE_PATTERNS = ("*.md", ".gitattributes")


def emit(progress: float, message: str) -> None:
    sys.stdout.write(json.dumps({"progress": round(progress, 4), "message": message}) + "\n")
    sys.stdout.flush()


def targets(model: str, engine: str) -> list:
    if model:
        info = model_info(model)
        if info is None or not info.repo:
            raise SystemExit("unknown model: {}".format(model))
        if engine and info.engine != engine:
            raise SystemExit("{} does not belong to engine {}".format(model, engine))
        return [info]
    if engine:
        found = [m for m in MODELS if m.engine == engine and m.repo]
        if not found:
            raise SystemExit("unknown engine: {}".format(engine))
        return found
    raise SystemExit("--model or --engine is required")


def download_pocket() -> str:
    """Pocket TTS pins every file to its own revision, so the library itself
    fetches exactly what it will load: each language model and the state of
    every preset voice offered in that language."""
    from pocket_tts import TTSModel

    for language in POCKET_PREFETCHED:
        name = POCKET_LANGUAGES[language]
        emit_detail("loading the {} model".format(name))
        model = TTSModel.load_model(language=name)
        for voice in POCKET_VOICES:
            if voice.language == language:
                model.get_state_for_audio_prompt(voice.id)
    # French, German, Italian and Portuguese download on their first use.
    return "pocket-tts ({})".format(", ".join(POCKET_LANGUAGES[l] for l in POCKET_PREFETCHED))


def emit_detail(message: str) -> None:
    sys.stderr.write("[tts] {}\n".format(message))
    sys.stderr.flush()


def sha256_of(path: str) -> str:
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(1 << 24), b""):
            digest.update(block)
    return digest.hexdigest()


def verify(info, root: str) -> None:
    """Checks the pinned files; a mismatch removes the repo from the cache so
    nothing reports it as downloaded, and fails the download."""
    for rel, expected in CHECKSUMS.get(info.id, {}).items():
        emit_detail("checking {}".format(rel))
        actual = sha256_of(os.path.join(root, rel))
        if actual != expected:
            repo_dir = os.path.dirname(os.path.dirname(os.path.realpath(root)))
            if os.path.basename(repo_dir).startswith("models--"):
                shutil.rmtree(repo_dir, ignore_errors=True)
            raise RuntimeError("{} of {} has sha256 {}, expected {}".format(rel, info.id, actual, expected))


def download(info) -> str:
    if info.id == "pocket-tts":
        return download_pocket()
    from huggingface_hub import snapshot_download

    allow = ALLOW_PATTERNS.get(info.id)
    root = snapshot_download(
        repo_id=info.repo,
        revision=REVISIONS.get(info.id),
        allow_patterns=list(allow) if allow else None,
        ignore_patterns=None if allow else list(IGNORE_PATTERNS),
    )
    verify(info, root)
    return root


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Download Terax TTS model weights")
    parser.add_argument("--model", default="")
    parser.add_argument("--engine", default="")
    args = parser.parse_args(argv)

    wanted = targets(args.model, args.engine)
    total = len(wanted)
    emit(0.0, "downloading {} model(s)".format(total))
    for index, info in enumerate(wanted):
        emit(index / total, "fetching {} from {}".format(info.id, info.repo))
        try:
            path = download(info)
        except Exception as exc:
            sys.stderr.write("[tts] download failed for {}: {}\n".format(info.id, exc))
            sys.stderr.flush()
            emit((index + 1) / total, "failed: {}".format(info.id))
            return 1
        emit((index + 1) / total, "ready: {} at {}".format(info.id, path))
    emit(1.0, "done")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
