import type { SttLocalModel } from "./settings";

/**
 * Local dictation engines and the memory tiers Settings, Dictation offers.
 * Closed lists, matching the Rust catalogue (`Engine::Rumble`,
 * `Engine::Cohere`) and the sidecar's models.
 */

export const STT_ENGINES = ["rumble", "cohere"] as const;
export type SttEngineId = (typeof STT_ENGINES)[number];

export const STT_ENGINE_LABELS: Record<SttEngineId, string> = {
  rumble: "Rumble",
  cohere: "Cohere Transcribe",
};

export const STT_MODEL_ENGINE: Record<SttLocalModel, SttEngineId> = {
  "rumble-2-flash": "rumble",
  "cohere-transcribe-2-nano": "cohere",
  "cohere-transcribe-2": "cohere",
};

export const STT_MODEL_LABELS: Record<SttLocalModel, string> = {
  "rumble-2-flash": "Rumble-2-Flash",
  "cohere-transcribe-2-nano": "Cohere Transcribe 2 Nano",
  "cohere-transcribe-2": "Cohere Transcribe 2",
};

/** Torch, transformers and their wheels, as installed into each engine's
 *  private venv (measured on macOS arm64: about 740 MB for Rumble and 745 MB
 *  for Cohere). The two Cohere sizes share one venv. */
export const STT_ENGINE_APPROX_BYTES: Record<SttEngineId, number> = {
  rumble: 800 * 1024 * 1024,
  cohere: 800 * 1024 * 1024,
};

/** `model.safetensors` plus tokenizer and config files: 1.02 GB for Rumble,
 *  0.91 GB for Nano and 4.29 GB for the 2B model. */
export const STT_MODEL_APPROX_BYTES: Record<SttLocalModel, number> = {
  "rumble-2-flash": 980 * 1024 * 1024,
  "cohere-transcribe-2-nano": 880 * 1024 * 1024,
  "cohere-transcribe-2": 4100 * 1024 * 1024,
};

/** What a model card shows about one installable model. */
export type SttModelDetails = {
  /** Short line under the title. */
  summary: string;
  /** Memory the model needs while it transcribes (VRAM or unified memory). */
  memory: string;
  asr: string;
  languages: string;
  /** Repository, precision and license, under the model's name. */
  source: string;
  facts: string[];
};

export const STT_MODEL_DETAILS: Record<SttLocalModel, SttModelDetails> = {
  "rumble-2-flash": {
    summary:
      "Rumble-2-Flash in bf16, not quantized. Fits in about 1 GB of VRAM or unified memory.",
    memory: "about 1.0 GB of weights",
    asr: "Rumble-2-Flash, 0.5B parameters, bf16 (fp32 on CPU)",
    languages: "45, Spanish and English included",
    source: "Reson8/Rumble-2-Flash, bf16 weights, Apache 2.0",
    facts: [
      "45 languages, Spanish and English included",
      "Silence transcribes to nothing, so no invented text",
      "Apache 2.0",
    ],
  },
  "cohere-transcribe-2-nano": {
    summary:
      "Cohere Transcribe 2 Nano in bf16, not quantized. Fits in about 1 GB of VRAM or unified memory.",
    memory: "about 0.9 GB of weights",
    asr: "Cohere Transcribe 2 Nano, 450M parameters, bf16 (fp32 on CPU)",
    languages: "14, Spanish and English included",
    source: "CohereLabs/cohere-transcribe-2.0-nano, bf16 weights, Apache 2.0",
    facts: [
      "Cohere reports 2.7% word errors in Spanish and 4.0% in English on FLEURS",
      "Your dictionary is applied to the text, since the model takes no hints",
      "Set the spoken language for short phrases: detection needs about 4 seconds",
      "Apache 2.0",
    ],
  },
  "cohere-transcribe-2": {
    summary:
      "Cohere Transcribe 2 in bf16, not quantized: the most accurate open recogniser when it was released.",
    memory: "about 4.3 GB of weights",
    asr: "Cohere Transcribe 2, 2B parameters, bf16 (fp32 on CPU)",
    languages: "14, Spanish and English included",
    source: "CohereLabs/cohere-transcribe-2.0, bf16 weights, Apache 2.0",
    facts: [
      "Cohere reports 2.1% word errors in Spanish and 3.0% in English on FLEURS",
      "Your dictionary is applied to the text, since the model takes no hints",
      "Set the spoken language for short phrases: detection needs about 4 seconds",
      "Apache 2.0",
    ],
  },
};

export type SttTierId = "light" | "medium" | "high";

export type SttTier = {
  id: SttTierId;
  label: string;
  /** Short line under the title. */
  summary: string;
  /** Memory the tier needs while it transcribes (VRAM or unified memory). */
  memory: string;
  asr: string;
  refiner: string;
  /** Shipped and installable, or listed so the next tiers are visible. */
  state: "available" | "planned";
  /** The tier's first installable model, null for planned tiers. */
  model: SttLocalModel | null;
  /** Every installable model of the tier, in the order Settings shows them. */
  models: readonly SttLocalModel[];
  facts: string[];
};

const RULES_REFINER =
  "Rules: fillers dropped by the model, repeated words collapsed, your dictionary and the writing style";

export const STT_TIERS: readonly SttTier[] = [
  {
    id: "light",
    label: "Light",
    summary:
      "Recognisers in bf16, not quantized, that fit in about 1 GB of VRAM or unified memory.",
    memory: "about 1 GB of weights",
    asr: "Rumble-2-Flash (0.5B) or Cohere Transcribe 2 Nano (450M)",
    refiner: RULES_REFINER,
    state: "available",
    model: "rumble-2-flash",
    models: ["rumble-2-flash", "cohere-transcribe-2-nano"],
    facts: ["For any machine with 8 GB of memory or a GPU with 2 GB"],
  },
  {
    id: "medium",
    label: "Medium",
    summary:
      "A larger recogniser for harder audio: noise, accents, long dictations. A language model that rewrites what you meant to say is planned.",
    memory: "about 4.3 GB of weights",
    asr: "Cohere Transcribe 2, 2B parameters, bf16",
    refiner: `${RULES_REFINER}. Planned: an LLM refiner of the LFM3-1.7B class`,
    state: "available",
    model: "cohere-transcribe-2",
    models: ["cohere-transcribe-2"],
    facts: ["For Macs with 16 GB and GPUs with 6 to 8 GB"],
  },
  {
    id: "high",
    label: "High",
    summary: "The best quality that still runs on this machine.",
    memory: "6 to 12 GB",
    asr: "Cohere Transcribe 2, bf16",
    refiner: "Larger LLM refiner with a longer context",
    state: "planned",
    model: null,
    models: [],
    facts: ["For Macs with 32 GB and GPUs with 12 GB or more"],
  },
];

/** The tier a model is listed under. */
export function tierOfModel(model: SttLocalModel): SttTier | null {
  return STT_TIERS.find((tier) => tier.models.includes(model)) ?? null;
}
