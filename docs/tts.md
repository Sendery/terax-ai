# Reading text aloud

Terax can speak. Selected terminal or editor text is synthesized on your own
machine by a local engine, played through the app, and nothing is sent anywhere.
The feature is off until you install an engine: no process runs, no model is
loaded, and no download happens on your behalf.

Everything lives in **Settings, Voice**, next to the existing voice input block.

## Isolation

Every byte the feature writes goes into one directory inside the app's local
data dir:

```
<app local data>/tts/
  runtime/uv/        private uv binary
  runtime/python/    private Python 3.11
  runtime/cache/     package cache
  engines/<engine>/  one virtual environment per engine
  models/hf/         model weights, shared between engines
  voices/samples/    imported voice samples
  server/            the sidecar sources
  logs/              install and server logs
  tmp/               scratch space for every child process
```

No shell profile, no `PATH`, no `~/.cache`, no `~/.local`, no system Python and
no system package manager is touched. **Purge everything** in the Storage card
deletes that directory and returns the machine to its prior state. **Reveal
folder** opens it in your file manager.

## Engines and models

An **engine** is a private Python environment and one sidecar process. A
**model** is a set of weights an engine loads. Both lists are closed: adding one
is a code change.

| Engine | Size on disk | Notes |
| --- | --- | --- |
| Kokoro | ~700 MB installed | Fast on CPU. Spanish and English. Preset voices. |
| Chatterbox | ~2.5 GB installed | Zero-shot voice cloning from a short sample. Uses `mps` on Apple silicon when it can, `cpu` otherwise. |
| Pocket TTS | ~800 MB installed | Kyutai's 100M model. CPU only, many times faster than real time. Spanish and English presets. |
| OmniVoice | ~1.6 GB installed | k2-fsa's diffusion model. Clones a sample, designs a voice from attributes, or picks one itself. |
| ZONOS3-Mini | ~1.8 GB installed | Zyphra's model through its MLX server. Apple Silicon only. 44.1 kHz, default voices and cloning. |

| Model | Engine | Languages | Voices | Expressiveness | Weights |
| --- | --- | --- | --- | --- | --- |
| `kokoro-82m` | Kokoro | Spanish, English | presets, and comma blends of presets | speed | ~330 MB |
| `chatterbox-multilingual` | Chatterbox | Spanish, English | cloned from your sample | exaggeration, guidance, temperature | ~3.2 GB |
| `chatterbox-turbo` | Chatterbox | English only | cloned from your sample | the same three, plus 19 paralinguistic tags | ~4.0 GB |
| `chatterbox-nano` | Chatterbox | English only | cloned from your sample | same as Turbo | ~3.0 GB |
| `pocket-tts` | Pocket TTS | Spanish, English | presets (Lola, Alba and 23 more) | none | ~480 MB |
| `omnivoice` | OmniVoice | Spanish, English | automatic, designed, or cloned from your sample | speed, diffusion steps | ~3.3 GB |
| `zonos3-mini` | ZONOS3-Mini | Spanish, English | 12 default voices, or cloned from your sample | temperature | ~1.2 GB |

### Tuned to the machine

Terax reads the machine once (the chip, its performance cores, the memory and
any NVIDIA GPU) and gives every engine a plan. The plan decides what the
**Automatic** device means, the precision, the CPU threads, int8 quantization,
the diffusion steps, and which PyTorch build an install pulls. Each engine card
shows its plan under "Tuned for", with the reason for each choice. Choosing a
device by hand still wins over the plan.

| Engine | Apple Silicon | NVIDIA GPU | Other CPUs |
| --- | --- | --- | --- |
| Kokoro, Chatterbox | Apple GPU (MPS) | CUDA | CPU, one thread per physical core (up to 8) |
| Pocket TTS | CPU, 2 threads, no quantization | CUDA, about 2.6 times its CPU | CPU, up to 4 threads, int8 on x86 |
| OmniVoice | MPS in float32, 16 steps; the audio tokenizer stays on the CPU | CUDA in float16, 32 steps | CPU in float32, 16 steps (slow) |
| ZONOS3-Mini | MLX on the GPU, quantized backbone | not offered | not offered |
| Voice Isolator | MPS in float32 | CUDA with bfloat16 autocast | CPU in float32, up to 8 threads (slow, with a warning) |

**Offered, warned, never hidden.** A plan refuses an engine only when the
architecture cannot run it: ZONOS3-Mini needs MLX, so it needs Apple Silicon.
A machine that is merely slow keeps every choice, and the plan's `warnings`
say what it costs (OmniVoice and the Voice Isolator on a CPU, OmniVoice with
less than 12 GB of memory). Warnings show in amber on the engine card; notes
stay the grey "Tuned for" list.

The Pocket TTS row was measured on an M4 Pro: 11.8 times real time on one
thread, 13.2 on two, no better on four; int8 measured 11.4 to 12.4, so it stays
off on the Mac. The whole sidecar, from the HTTP request to the WAV, answered a
second Spanish sentence in 0.27 s for 3.8 s of audio.

On Linux and Windows, an install passes `--torch-backend` to uv: `cpu` when
there is no NVIDIA GPU, which keeps several gigabytes of CUDA wheels off the
disk, and `auto` when there is one, so the wheels match the driver. macOS
wheels already carry MPS.

Notes per engine:

- **Pocket TTS** downloads the model for each language and the state of each
  preset voice it offers. Cloning from a sample is not offered: Kyutai keeps
  those weights behind a Hugging Face login.
- **OmniVoice** installs without the Gradio demo and training packages its
  package lists as dependencies (`excludes-omnivoice.txt`): 46 packages instead
  of 91. Cloning needs the sample's transcript, so the first use of a sample
  transcribes it with Whisper (a 1.6 GB download on that first use) and saves
  the resulting voice prompt in the private temporary folder; every later
  sentence reuses it. Voice design was trained on English and Chinese only, so
  the Spanish designed voices are the less predictable ones.
- **ZONOS3-Mini** installs Zyphra's packages from one pinned commit of their
  repository (Python 3.12, and `git` on PATH, as Chatterbox needs). The
  download takes only what reading needs: the quantized backbone, the compact
  decoder, the speaker encoder, the steering bundle and the default voices
  (about 1.2 GB). The raw-reference encoders (5.5 GB) are left out, so a sample
  is cloned through its speaker embedding. The MLX server runs inside the
  sidecar process, on a loopback port, so it stops with the sidecar. On other
  machines the engine card says why it is not offered: Zyphra's CUDA and ggml
  servers need a build toolchain Terax does not install.

Settings, Voice has four tabs, in the order they are used:

- **Voices**: the default voice of each enabled language and a gallery of every
  voice from every provider, with **Listen** and **Use**. A voice that cannot
  speak yet says the one thing missing (Install X, Download N MB, Needs a
  sample, Not available on this machine) and offers that action. Filter by All,
  Ready or After install. **New cloned voice** opens the editor on a cloning
  model.
- **Providers**: one card per engine, as a catalogue: languages, how it gets
  its voices, disk, its plan for this machine, and **Speed here**, the median
  real-time factor of the last synthesis requests Terax made with it ("Not
  measured yet" until three clips were timed). **Install** brings the runtime if
  it is missing, the engine and its default model in one job with one log
  (Kokoro-82M, Chatterbox Multilingual, Pocket TTS, OmniVoice, ZONOS3-Mini);
  Chatterbox lists Turbo and Nano to download separately. Each provider has its
  own **Device**, with the plan's choice marked as recommended; the select is
  hidden where the plan leaves no choice (ZONOS3-Mini, Pocket TTS on Apple
  Silicon). A dev.25 setting that forced one device on every engine is copied
  to each engine once.
- **Languages**: the languages Terax reads in, each with its default voice,
  plus the language to use when unsure. **Add a language** offers French,
  German, Italian and Portuguese when some provider speaks them, with how many
  of those providers are installed.
- **Advanced**: the runtime, the idle stop, storage and any other cached
  weights to purge.

Dictation (speech to text) has its own Settings section.

Every install step runs as a cancellable background job with a live log; a
failed install leaves no half-registered engine. **Start** and **Stop** control
the sidecar, and the idle stop shuts it down after a few quiet minutes so an
installed engine costs no memory when you are not using it.

### Languages per provider

| Provider | Spanish | English | French | German | Italian | Portuguese |
| --- | --- | --- | --- | --- | --- | --- |
| Kokoro | Dora, Alex, Santa | 12 presets | Siwis | no | Sara, Nicola | Dora, Alex, Santa |
| Chatterbox Multilingual | built-in or clone | built-in or clone | built-in or clone | built-in or clone | built-in or clone | built-in or clone |
| Chatterbox Turbo, Nano | no | built-in or clone | no | no | no | no |
| Pocket TTS | Lola | 21 voices | Estelle | Juergen | Giovanni | Rafael |
| OmniVoice | automatic, designed or clone | automatic, designed or clone | automatic, designed or clone | automatic, designed or clone | automatic, designed or clone | automatic, designed or clone |
| ZONOS3-Mini | Ximena, Rodrigo | 10 voices | Gaspard | Liesel, Wolfgang | Ginevra, Lorenzo | Leonor, Thiago |

Pocket TTS installs its Spanish and English models; the French, German,
Italian and Portuguese ones download the first time they read. Each language's
first voice in Pocket TTS is its native speaker; the others keep their accent.

## Voices

Every voice a model speaks with nothing to configure is a voice in its own
right: Kokoro and Pocket TTS presets, ZONOS3-Mini default voices, OmniVoice's
automatic and designed voices, and the speaker in each Chatterbox checkpoint.
They are generated, not stored, with ids of the form
`preset:<model>:<language>:<voice>` (for example
`preset:pocket-tts:es-ES:lola`). A stored **profile** exists only once you
customize one of them (speed, parameters, style) with **Customize**, or clone
a sample. A profile is a name, a model, a language, a preset id or sample,
parameters and a style definition. A sample is converted to mono 24 kHz in the
app before it is stored, and must be in the profile's language: cloning does
not translate.

Each language has exactly one default voice, a preset or a profile, which is
what makes "read this in Spanish" deterministic. A fresh install points Spanish,
English, French, Italian and Portuguese at Kokoro (the smallest download) and
German at Pocket TTS. The same list is used everywhere: the Voices gallery, the
status-bar picker (it lists voices of each enabled language, not models), the
Reader's "Voice for this document" menu and `tts.voices` for agents.

The voice editor has **Listen**, with a sentence you can edit, to hear the
settings before saving, and lists every preset without starting the engine
(Kokoro still accepts a typed id or a comma blend). To clone, **Record 10 s**
records from the microphone while you read the sentence shown in the voice's
language, or **Import** takes a file.

Stores written by dev.25 or earlier are migrated once: seeded profiles you never
changed are removed and the defaults that named them point at the equivalent
preset; anything you edited stays as your own profile. Documents and history
that still name an old id such as `builtin-es-dora` resolve to its preset.

The style block holds a persona, free-form instructions and tags. It is a
description of how the voice should sound, used when an agent writes text for
that voice; it is not sent to the engine as a prompt.

## Reading something aloud

| Surface | How |
| --- | --- |
| Terminal, editor, Markdown | Select text, right-click, **Speak**: default voice, a language, or one specific profile. **Stop** is in the same menu while anything plays, Speak or the Reader. The same menu offers the Reader's Read here and Read in new tab. |
| Shortcut | `Mod+Shift+R` speaks the current selection, or says why it cannot (nothing selected, a private terminal). `Mod+Shift+.` stops whatever is sounding and only claims the key while something is. |
| Command palette | The **Voice** group: Speak selection, in Spanish, in English, Stop, open voice settings. |

Long text is stripped of ANSI escapes and prompt noise, split into
sentence-sized chunks and played as a queue, so audio starts before the whole
text is synthesized. Total speech is capped at 8192 characters; the rest is
dropped, the result says so, and a "Read up to 8 KB" notice tells you when it
happened from a menu or a shortcut. The status bar shows a pill while it speaks,
with the voice name, the chunk position and a stop button, and a compact
"TTS ready" pill while an engine is loaded and idle.

Private terminals do not offer **Speak**. They are hidden from the AI and from
snapshots, and speech keeps the same boundary: the shortcut and the palette say
so instead of reading.

### Speech Bubble

Open **Speech Bubble** from the command palette's **Voice** group. Paste or
write text, pick a language and voice, and press Play or Ctrl/Command+Enter.
The bubble stays above other windows while the main Terax window is minimized.
It remembers its language and each language's selected voice. Drafts are held
only while the bubble is open. Install or download a voice from **Voice settings**
when setup is required.

To run just the bubble in the development sandbox:

```sh
VITE_TERAX_SPEECH_BUBBLE_ONLY=1 pnpm dev:sandbox
```

## Pi and the AI agent

Pi reaches the feature through the command registry:

| Command | Payload | Returns |
| --- | --- | --- |
| `tts.status` | none | runtime, engines, models, jobs, disk usage, and what is being spoken. Never a sidecar token. |
| `tts.start` | `engine` | `{ engine, starting: true }` |
| `tts.stop` | `engine?` | `{ stopped: [...] }` |
| `tts.install` | `engine`, `withModel?` (default true: the engine's default model in the same job) | `{ jobId }` |
| `tts.download` | `model` | `{ jobId }` |
| `tts.voices` | `language?` | every voice (profiles and presets) of the enabled languages or one language: id, provider, kind, default, ready, missing |
| `tts.speak` | `text`, `voiceId?`, `language?` | `{ voiceId, chunks, truncated, started: true }` |
| `tts.stopSpeaking` | none | `{ stopped }` |

The `@crynta/pi-terax` extension also exposes `terax_speak` as a shortcut for
`tts.speak`, and bundles the `terax-tts` skill, which documents when to speak,
how to pick a voice, and how to write text for each model (Chatterbox
paralinguistic tags, Kokoro pacing). See
[`docs/pi-terax.md`](pi-terax.md#ttsspeak).

Starting an engine and synthesizing the first chunk both take longer than the
bridge's response window, so `tts.start` and `tts.speak` return as soon as the
work is accepted and progress shows up in `tts.status`.

`app.snapshot` reports which engines are installed and running, which models are
downloaded, and whether the window is speaking. It never carries the text being
read, a token, or a sample path.

## Dictation engine

Dictation (speech to text) runs on the same private runtime: same uv, same
Python, same hardware plan, same loopback sidecar with its own token. The
dictation engines are listed apart from the reading ones (`transcribers` and
`transcriberModels` in the status) so no voice list ever shows them. Plan and
tiers: `docs/plans/2026-11-21-local-dictation.md`.

| Engine | Model | Languages | Weights | How it runs |
| --- | --- | --- | --- | --- |
| Rumble | `rumble-2-flash` (Reson8, 0.5B, Apache 2.0) | 45 detected; the six app languages can be forced | ~1.0 GB, bf16 | `mps` or `cuda` in bfloat16 (float16 on GPUs without it), `cpu` in float32 |
| Cohere | `cohere-transcribe-2-nano` (Cohere Labs, 450M, Apache 2.0) and `cohere-transcribe-2` (2B) | 14 detected (no label returned); the six app languages can be forced | ~0.9 GB and ~4.3 GB, bf16 | `mps` or `cuda` in bfloat16 (float32 on GPUs without it: float16 zeroes the RMSNorm epsilon), `cpu` in float32 |

Measured on an M4 Pro through the sidecar: 11.3 s of Spanish in 0.33 s on MPS
and 1.05 s on the CPU; 88 s in 2.5 s on MPS (three 30 s windows); four seconds
of silence come back empty. The process footprint is about 2.0 GB on MPS
(weights, PyTorch and the Metal allocations) and 2.4 GB on the CPU in float32.

Cohere needs `transformers==5.27.0` (the first release with `cohere_asr_v2`,
no remote code), so it has its own venv (`requirements-cohere.txt`) and the
Rumble pins stay at 5.24.0. Both sizes are pinned to a commit in
`engines/base.py`; `download.py` fetches only the files the processor and the
model read (no fp8 scales, images or test clips) and checks the weights'
sha256, deleting the repo from the cache on a mismatch. A load reads the
pinned snapshot offline and refuses it unless `model.safetensors` resolves to
the blob named after that sha256. torchaudio is left out: transformers only
needs it for word timestamps, which dictation does not request. The prompt has
no free text, so the `X-Terax-Context` terms are ignored and `filler` picks
the transcript mode: `clean` (fillers and repetitions dropped) unless fillers
are wanted, then `verbatim`. `digits` has no switch; the model writes numbers
as digits by itself. With `language=auto` the model does not report what it
detected, so the response carries `language: null`.

Measured on an 8 GB M2 through the sidecar's `Host` and engine, with the
pinned venv, while other builds kept the machine busy (load average about 10),
on clips spoken by macOS `say` (Mónica, Samantha):

| Model | Device | Load | 14 s Spanish | 15.6 s English | 2.9 s Spanish | Memory | Word errors |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Cohere Transcribe 2 Nano | MPS bf16 | 1.7 s from memory, self-test 2.9 s | 0.56 s (25x) | 0.49 s (32x) | 0.15 s (19x) | 1.7 GB MPS, 2.7 GB peak | 0 on all four clips |
| Cohere Transcribe 2 Nano | CPU fp32, 4 threads | self-test 1.1 s | 1.30 s (11x) | 1.16 s (13x) | 0.59 s (5x) | 2.1 GB | 0 |
| Rumble-2-Flash | MPS bf16 | 2.2 s from memory, self-test 4.9 s | 1.20 s (12x) | 0.96 s (16x) | 0.30 s (10x) | 1.4 GB MPS, 2.2 GB peak | 0 |

Nano also ran at 53x on the Spanish clip in a quieter moment. Both were exact
on these clean synthetic clips; real microphones and accents are where the
published FLEURS numbers (Nano 2.7% Spanish, 4.0% English) apply. The 2B model
was not run: 4.3 GB of weights on that 8 GB machine, with under 8 GB of free
disk, would have swapped. Rumble's CPU run swapped and is not reported.

`POST /transcribe` takes a 16 kHz mono 16-bit WAV body (up to 20 MB) with
`model`, `language` (`auto` or an app tag) and the `filler`, `verbatim` and
`digits` switches in the query, and the dictionary terms in the
`X-Terax-Context` header (URL-encoded, up to 2000 characters), which the model
uses as context biasing. `/warmup` on a dictation engine also transcribes one
second of silence and reports `selfTest`. `/synthesize` on a dictation engine,
and `/transcribe` on a reading engine, answer 409 `wrong_kind`.

## Audio cleanup

The **Voice Isolator** ([Inworld](https://github.com/inworld-ai/voice-isolator),
Apache 2.0) removes noise and background around a voice while keeping the
speaker's timbre. It is a third kind of engine, `cleanup`, on the same runtime,
installer and loopback sidecar, reported apart as `cleaners` and
`cleanerModels` in the status. Its card is in **Settings, Voice, Advanced**.

| Engine | Model | Weights | Installed |
| --- | --- | --- | --- |
| Voice Isolator | `voice-isolator-v1`, the offline checkpoint (64M parameters, 48 kHz) | 256 MB, pinned to commit `9b0285b` and checked against its SHA-256 at load | 830 MB with CPU PyTorch; 4.9 GB with the CUDA build an NVIDIA machine installs |

Three switches, all off until you turn them on:

- **Clean dictation input**: each dictated segment is cleaned before it is
  transcribed. Also in Settings, Dictation, Style.
- **Clean reading output**: Speak and the Reader clean each sentence before it
  plays. Synthesized speech is usually clean already; this helps most with a
  cloned voice that copied a noisy sample. The Reader keeps cleaned clips in
  their own cache folder, so switching it on or off never replays the other
  kind, and readings cached before keep their clips.
- **Clean imported voice samples**: the sample is cleaned once, before it is
  stored for cloning. Also in the voice editor, under the sample.

When a switch is on but cleanup cannot run (not installed, model missing, the
engine failed), the audio is used as recorded and the reason shows once per
session. Dictation and reading never fail because of cleanup. A cancelled
dictation or reading still cancels.

Measured on Linux with the pinned requirements, through the sidecar, on 10.8 s
of noisy speech:

| Device | Time | Per second of audio |
| --- | --- | --- |
| RTX 3060 (CUDA) | 4.3 s warm, 6.4 s cold | about 0.35 s |
| CPU, 16 threads | 88 to 97 s | about 8.7 s |

The model is a band-split Mamba. Its fast CUDA kernels (`mamba-ssm`) need a
compiler toolchain, which Terax does not install, so the scan runs in plain
PyTorch on every device; that is what makes the CPU slow. Apple Silicon (MPS)
is supported by the package from PyTorch 2.6 but has not been measured yet, so
its card carries a warning until it is. When this macOS lacks the Metal FFT the
model needs, the engine uses the CPU instead.

`POST /isolate?model=voice-isolator-v1` takes a mono 16-bit PCM WAV between 8
and 48 kHz (up to 20 MB) and answers with a WAV of the same rate and frame
count. Under 20 ms of audio comes back untouched. `/synthesize` and
`/transcribe` on the cleanup engine, and `/isolate` on any other engine, answer
409 `wrong_kind`.

## Removing everything

- **Stop** an engine to free its memory, or let Idle stop do it.
- **Remove** on an engine card deletes its virtual environment.
- Purge a single model from the Models card, or an unknown cache entry.
- **Purge everything** in the Storage card stops every sidecar and deletes the
  whole directory, including the private Python. Voice profiles live in their
  own settings store (`terax-tts-voices.json`) and survive a purge, so
  reinstalling brings your voices back; imported samples do not, since they
  lived in the purged folder.
