/** A recording read back from its folder: the listing, the manifest and its text. */
import {
  getRecording,
  pathsOf,
  type RecordingEntry,
  readRecordingText,
} from "@/modules/sketch/recording/lib/files";
import {
  RECORDING_FILES,
  type RecordingFile,
  type RecordingManifest,
  recordingText,
} from "@/modules/sketch/recording/lib/manifest";

export type LoadedRecording = {
  entry: RecordingEntry;
  manifest: RecordingManifest;
};

export async function loadRecording(id: string): Promise<LoadedRecording> {
  const entry = await getRecording(id);
  if (!entry.manifest) throw new Error("The recording is incomplete");
  return { entry, manifest: entry.manifest };
}

function readIf(
  id: string,
  file: RecordingFile,
  present: string | undefined,
): Promise<string | null> {
  return present
    ? readRecordingText(id, file).catch(() => null)
    : Promise.resolve(null);
}

/** The transcript and the action log as they were written, null when absent. */
export async function readTexts({ entry }: LoadedRecording): Promise<{
  transcript: string | null;
  actions: string | null;
}> {
  const [transcript, actions] = await Promise.all([
    readIf(
      entry.id,
      RECORDING_FILES.transcriptText,
      entry.files.transcriptText,
    ),
    readIf(entry.id, RECORDING_FILES.actionsText, entry.files.actionsText),
  ]);
  return { transcript, actions };
}

/** Everything about the recording as one text: files, transcript and actions. */
export async function loadRecordingText(
  loaded: LoadedRecording,
): Promise<string> {
  const { transcript, actions } = await readTexts(loaded);
  return recordingText(
    loaded.manifest,
    pathsOf(loaded.entry),
    transcript,
    actions ?? "",
  );
}
