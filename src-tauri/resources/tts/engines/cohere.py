"""Cohere Transcribe 2, dictation in two sizes: Nano (450M) and the 2B model.

A FastConformer encoder with a small Transformer decoder, native in
transformers 5.27 (`cohere_asr_v2`, no remote code). The weights are bf16:
0.9 GB for Nano and 4.3 GB for the 2B model, run in the precision the hardware
plan picks: bfloat16 on a GPU, float32 on a CPU. On an NVIDIA GPU without
bfloat16 it stays in float32, because the model's RMSNorm epsilon (2.4e-10)
is zero in float16.

The prompt takes two controls: the language (one of 14, or none to detect
it) and the transcript mode, `verbatim` (fillers and repetitions kept) or
`clean`. There is no free-form prompt, so the user's dictionary terms only
reach the text through the tidy-up in the app. Audio is cut into windows of
at most 30 seconds here, below the processor's own 35 second chunking.
"""

from __future__ import annotations

import os
import sys
from typing import Optional

from .base import (
    COHERE_LANGUAGES,
    COHERE_MODELS,
    COHERE_WEIGHTS,
    MODELS,
    TRANSCRIPTION_SAMPLE_RATE,
    Engine,
    hf_hub_cache,
    join_pieces,
    split_windows,
)
from .plan import apply_threads, load_plan, resolve_device, torch_dtype

# The checkpoint's generation default. Passed explicitly, because without
# `generation_config.json` transformers falls back to 20 new tokens and cuts
# a window off mid-sentence; 30 s of fast speech stays well below 512.
MAX_NEW_TOKENS = 512


def _log(message: str) -> None:
    try:
        sys.stderr.write("[tts] {}\n".format(message))
        sys.stderr.flush()
    except (OSError, ValueError):
        pass


def transcript_mode(options: dict) -> str:
    """`clean` drops fillers and repeated words together, so it is used
    whenever fillers are unwanted; asking for fillers keeps the verbatim text."""
    return "verbatim" if options.get("filler", False) else "clean"


def language_code(language: Optional[str]) -> Optional[str]:
    """The model's code for an app language, None to let it detect one."""
    if not language:
        return None
    return COHERE_LANGUAGES.get(language)


def snapshot_dir(model: str) -> str:
    """Where the pinned revision of `model` sits in the hub cache."""
    pinned = COHERE_MODELS[model]
    folder = "models--" + pinned["repo"].replace("/", "--")
    return os.path.join(hf_hub_cache(), folder, "snapshots", pinned["revision"])


def weights_match(model: str) -> bool:
    """The hub cache names each LFS blob after its sha256, and the download
    checked the content against it, so the blob the snapshot points at says
    whether these are the pinned weights."""
    link = os.path.join(snapshot_dir(model), COHERE_WEIGHTS)
    try:
        blob = os.path.basename(os.path.realpath(link))
    except OSError:
        return False
    return os.path.isfile(link) and blob == COHERE_MODELS[model]["sha256"]


class CohereEngine(Engine):
    id = "cohere"
    kind = "transcription"

    def __init__(self) -> None:
        self._plan = load_plan()
        self._processor = None
        self._model = None
        self._device: Optional[str] = None

    def models(self) -> list:
        return [m for m in MODELS if m.engine == self.id]

    def voices(self, model: str) -> list:
        return []

    def effective_device(self) -> Optional[str]:
        return self._device

    def load(self, model: str, device: str) -> None:
        if model not in COHERE_MODELS:
            raise ValueError("cohere cannot load {}".format(model))
        if self._model is not None:
            return
        if not weights_match(model):
            raise RuntimeError(
                "{} is not the pinned download; remove the model and download it again".format(model)
            )
        import torch
        from transformers import AutoModelForSpeechSeq2Seq, AutoProcessor

        resolved = resolve_device(device, self._plan)
        if resolved == "mps" and not torch.backends.mps.is_available():
            resolved = "cpu"
        if resolved == "cuda" and not torch.cuda.is_available():
            resolved = "cpu"
        if resolved not in ("cpu", "mps", "cuda"):
            resolved = "cpu"
        dtype = torch_dtype(self._plan.dtype or "bfloat16", resolved)
        if dtype == torch.float16:
            dtype = torch.bfloat16
        if resolved == "cuda" and dtype == torch.bfloat16 and not torch.cuda.is_bf16_supported():
            dtype = torch.float32
        if resolved == "cpu":
            apply_threads(self._plan)
        root = snapshot_dir(model)
        processor = AutoProcessor.from_pretrained(root)
        loaded = AutoModelForSpeechSeq2Seq.from_pretrained(root, dtype=dtype)
        self._model = loaded.to(resolved).eval()
        self._processor = processor
        self._device = resolved
        _log("{} loaded on {} in {}".format(model, resolved, str(dtype).replace("torch.", "")))

    def unload(self) -> None:
        self._model = None
        self._processor = None
        self._device = None
        try:
            import torch

            if torch.backends.mps.is_available():
                torch.mps.empty_cache()
            if torch.cuda.is_available():
                torch.cuda.empty_cache()
        except Exception:
            pass

    def synthesize(self, model, text, language, voice, sample_path, params) -> tuple:
        raise NotImplementedError("cohere transcribes; it does not read aloud")

    def transcribe(
        self,
        model: str,
        pcm,
        language: Optional[str],
        context: Optional[str],
        options: dict,
    ) -> dict:
        if self._model is None or self._processor is None:
            raise RuntimeError("cohere is not loaded")
        import numpy as np
        import torch

        samples = np.asarray(pcm, dtype=np.int16).astype(np.float32) / 32768.0
        code = language_code(language)
        mode = transcript_mode(options)
        pieces = []
        for start, end in split_windows(samples, TRANSCRIPTION_SAMPLE_RATE):
            inputs = self._processor.apply_transcription_request(
                samples[start:end],
                language=code,
                transcript_mode=mode,
            ).to(self._model.device, dtype=self._model.dtype)
            with torch.inference_mode():
                output = self._model.generate(**inputs, max_new_tokens=MAX_NEW_TOKENS)
            texts = self._processor.decode(
                output,
                skip_special_tokens=True,
                audio_chunk_index=inputs["audio_chunk_index"],
            )
            pieces.append(texts[0] if texts else "")
        # Without a forced language the model does not say which one it heard.
        return {"text": join_pieces(pieces), "language": language if code else None}
