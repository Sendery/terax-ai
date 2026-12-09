import { describe, expect, it } from "vitest";
import type { TtsEnginePlan, TtsHardware } from "@/modules/tts/lib/native";
import {
  STT_ENGINE_APPROX_BYTES,
  STT_ENGINES,
  STT_MODEL_APPROX_BYTES,
  STT_MODEL_DETAILS,
  STT_MODEL_ENGINE,
  STT_TIERS,
  tierOfModel,
} from "./catalog";
import { sttDeviceChoices } from "./devices";
import { installActionFor, type StatusWithTranscribers } from "./native";
import { STT_LOCAL_MODELS } from "./settings";

const PLAN: TtsEnginePlan = {
  supported: true,
  unsupportedReason: null,
  device: "mps",
  dtype: "bfloat16",
  threads: null,
  quantize: false,
  steps: null,
  torchBackend: "cpu",
  notes: [],
};

function hardware(overrides: Partial<TtsHardware> = {}): TtsHardware {
  return {
    os: "macos",
    arch: "aarch64",
    cpu: "Apple M4 Pro",
    appleSilicon: true,
    performanceCores: 10,
    efficiencyCores: 4,
    logicalCpus: 14,
    memoryBytes: 48 * 1024 ** 3,
    avx2: false,
    avx512: false,
    nvidia: null,
    ...overrides,
  };
}

describe("dictation tiers", () => {
  it("ships Light and Medium and lists High as planned", () => {
    expect(STT_TIERS.map((t) => [t.id, t.state, t.models])).toEqual([
      ["light", "available", ["rumble-2-flash", "cohere-transcribe-2-nano"]],
      ["medium", "available", ["cohere-transcribe-2"]],
      ["high", "planned", []],
    ]);
    for (const tier of STT_TIERS) {
      expect(tier.model).toBe(tier.models[0] ?? null);
    }
  });

  it("lists every local model under exactly one tier", () => {
    for (const model of STT_LOCAL_MODELS) {
      expect(STT_TIERS.filter((t) => t.models.includes(model))).toHaveLength(1);
      expect(STT_MODEL_DETAILS[model].source).toMatch(/Apache 2\.0$/);
    }
    expect(tierOfModel("cohere-transcribe-2-nano")?.id).toBe("light");
    expect(tierOfModel("cohere-transcribe-2")?.id).toBe("medium");
  });

  it("keeps Light near 1 GB of weights and both Cohere sizes on one engine", () => {
    for (const model of STT_TIERS[0].models) {
      expect(STT_MODEL_APPROX_BYTES[model]).toBeLessThan(1.1 * 1024 ** 3);
    }
    expect(STT_MODEL_APPROX_BYTES["cohere-transcribe-2"]).toBeGreaterThan(3.5 * 1024 ** 3);
    for (const model of STT_LOCAL_MODELS) {
      expect(STT_ENGINES).toContain(STT_MODEL_ENGINE[model]);
      expect(STT_ENGINE_APPROX_BYTES[STT_MODEL_ENGINE[model]]).toBeGreaterThan(0);
    }
    expect(STT_MODEL_ENGINE["cohere-transcribe-2-nano"]).toBe(STT_MODEL_ENGINE["cohere-transcribe-2"]);
  });
});

describe("installActionFor", () => {
  const cohere = (installed: boolean, specVersion: number | null = 1) => ({
    id: "cohere",
    installed,
    specVersion,
    installedAt: null,
    latestSpecVersion: 1,
    running: false,
    port: null,
    token: null,
    device: null,
    pid: null,
    sizeBytes: 0,
  });
  const status = (installed: boolean, nano: boolean, specVersion: number | null = 1) =>
    ({
      transcribers: [cohere(installed, specVersion)],
      transcriberModels: [
        { id: "cohere-transcribe-2-nano", engine: "cohere", downloaded: nano, sizeBytes: 1 },
        { id: "cohere-transcribe-2", engine: "cohere", downloaded: false, sizeBytes: 0 },
      ],
    }) as unknown as StatusWithTranscribers;

  it("installs the engine with the model, or downloads only the model", () => {
    expect(installActionFor(status(false, false), "cohere-transcribe-2")).toBe("install");
    expect(installActionFor(status(true, true), "cohere-transcribe-2")).toBe("download");
    expect(installActionFor(status(true, true), "cohere-transcribe-2-nano")).toBe("none");
    expect(installActionFor(status(true, true, 0), "cohere-transcribe-2-nano")).toBe("install");
    expect(installActionFor(null, "rumble-2-flash")).toBe("install");
  });
});

describe("sttDeviceChoices", () => {
  it("offers the Apple GPU on Apple Silicon, labelled with the plan's pick", () => {
    expect(sttDeviceChoices(PLAN, hardware())).toEqual([
      { id: "auto", label: "Automatic (recommended: Apple GPU)" },
      { id: "cpu", label: "CPU" },
      { id: "mps", label: "Apple GPU (MPS)" },
    ]);
  });

  it("offers CUDA with an NVIDIA card and nothing when unsupported", () => {
    const nvidia = hardware({
      appleSilicon: false,
      nvidia: { name: "RTX 4060", memoryMb: 8192, driver: "560" },
    });
    expect(sttDeviceChoices({ ...PLAN, device: "cuda" }, nvidia).map((c) => c.id)).toEqual([
      "auto",
      "cpu",
      "cuda",
    ]);
    expect(sttDeviceChoices({ ...PLAN, supported: false }, nvidia)).toEqual([]);
    expect(sttDeviceChoices(null, null)[0]).toEqual({ id: "auto", label: "Automatic" });
  });
});
