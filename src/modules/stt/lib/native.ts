import { invoke } from "@tauri-apps/api/core";
import type { TtsDevice } from "@/modules/tts/lib/engines";
import type {
  TtsEnginePlan,
  TtsStartResult,
  TtsStatus,
} from "@/modules/tts/lib/native";
import { STT_MODEL_ENGINE, type SttEngineId } from "./catalog";
import type { SttLocalModel } from "./settings";

/** One local dictation engine, as `tts_status` reports it under
 *  `transcribers`. Same shape as a speech engine's entry. */
export type SttEngineStatus = {
  id: SttEngineId;
  installed: boolean;
  specVersion: number | null;
  installedAt: number | null;
  latestSpecVersion: number;
  running: boolean;
  port: number | null;
  /** Per-launch bearer token. Never rendered and never logged. */
  token: string | null;
  device: TtsDevice | null;
  pid: number | null;
  sizeBytes: number;
  plan?: TtsEnginePlan;
  pythonVersion?: string;
  torchBackend?: string | null;
};

export type SttModelStatus = {
  id: SttLocalModel;
  engine: SttEngineId;
  downloaded: boolean;
  sizeBytes: number;
};

/** The speech status with the dictation engines the backend adds beside the
 *  reading ones. Absent from a backend older than dev.27. */
export type StatusWithTranscribers = TtsStatus & {
  transcribers?: SttEngineStatus[];
  transcriberModels?: SttModelStatus[];
};

export function transcriberStatusOf(
  status: TtsStatus | null | undefined,
  engine: SttEngineId,
): SttEngineStatus | null {
  const list = (status as StatusWithTranscribers | null | undefined)?.transcribers;
  return list?.find((entry) => entry.id === engine) ?? null;
}

export function transcriberModelStatusOf(
  status: TtsStatus | null | undefined,
  model: SttLocalModel,
): SttModelStatus | null {
  const list = (status as StatusWithTranscribers | null | undefined)
    ?.transcriberModels;
  return list?.find((entry) => entry.id === model) ?? null;
}

/** The same Tauri commands the reading engines use, with dictation ids. */
export const sttNative = {
  status: () => invoke<StatusWithTranscribers>("tts_status"),
  /** Installs the engine and, unless `withModel` is false, downloads `model`
   *  (which must belong to it) or the engine's default model. */
  installEngine: (engine: SttEngineId, withModel = true, model?: SttLocalModel) =>
    invoke<number>(
      "tts_install_engine",
      model && withModel ? { engine, withModel, model } : { engine, withModel },
    ),
  removeEngine: (engine: SttEngineId) =>
    invoke<number>("tts_remove_engine", { engine }),
  downloadModel: (model: SttLocalModel) =>
    invoke<number>("tts_download_model", { model }),
  removeModel: (model: SttLocalModel) =>
    invoke<void>("tts_remove_model", { model }),
  start: (engine: SttEngineId, device: TtsDevice) =>
    invoke<TtsStartResult>("tts_start", { engine, device }),
  stop: (engine: SttEngineId) => invoke<void>("tts_stop", { engine }),
};

/** What installing `model` takes: the engine and the model in one job, only
 *  the model when its engine is installed and current, or nothing. */
export type SttInstallAction = "install" | "download" | "none";

export function installActionFor(
  status: TtsStatus | null | undefined,
  model: SttLocalModel,
): SttInstallAction {
  const entry = transcriberStatusOf(status, STT_MODEL_ENGINE[model]);
  const current =
    !!entry?.installed &&
    (entry.specVersion === null || entry.specVersion === entry.latestSpecVersion);
  if (!current) return "install";
  return transcriberModelStatusOf(status, model)?.downloaded ? "none" : "download";
}

/** Installs whatever `model` still lacks; the job id, or null when nothing
 *  was missing. */
export async function installSttModel(
  status: TtsStatus | null | undefined,
  model: SttLocalModel,
): Promise<number | null> {
  switch (installActionFor(status, model)) {
    case "install":
      return sttNative.installEngine(STT_MODEL_ENGINE[model], true, model);
    case "download":
      return sttNative.downloadModel(model);
    default:
      return null;
  }
}
