import type { RemoteApi } from "@/modules/remote/web/api";
import { Icon, type IconName } from "@/modules/remote/web/components/Icon";
import { Overlay } from "@/modules/remote/web/components/Overlay";
import { prepareImage } from "@/modules/remote/web/lib/images";
import { useCallback, useEffect, useRef, useState } from "react";

export type Attachment = {
  id: string;
  name: string;
  preview: string;
  bytes: number;
  uploadId: string | null;
  error: string | null;
};

let sequence = 0;

/**
 * Images attached to the next message. Each one is scaled and uploaded as
 * soon as it is picked, so sending only names the uploads.
 */
export function useAttachments(api: RemoteApi) {
  const [items, setItems] = useState<Attachment[]>([]);
  const live = useRef(new Set<string>());

  const update = useCallback(
    (id: string, patch: Partial<Attachment>) =>
      setItems((list) =>
        list.map((a) => (a.id === id ? { ...a, ...patch } : a)),
      ),
    [],
  );

  const add = useCallback(
    (files: FileList | null) => {
      for (const file of Array.from(files ?? [])) {
        sequence += 1;
        const id = `a${sequence}`;
        const preview = URL.createObjectURL(file);
        live.current.add(id);
        setItems((list) => [
          ...list,
          {
            id,
            name: file.name || "image",
            preview,
            bytes: file.size,
            uploadId: null,
            error: null,
          },
        ]);
        void (async () => {
          try {
            const ready = await prepareImage(file);
            const upload = await api.upload(ready.blob, ready.mime);
            if (live.current.has(id))
              update(id, { uploadId: upload.uploadId, bytes: ready.blob.size });
          } catch (error) {
            if (live.current.has(id))
              update(id, {
                error:
                  error instanceof Error && error.message
                    ? error.message
                    : "The image could not be sent",
              });
          }
        })();
      }
    },
    [api, update],
  );

  const remove = useCallback((id: string) => {
    live.current.delete(id);
    setItems((list) => {
      const gone = list.find((a) => a.id === id);
      if (gone) URL.revokeObjectURL(gone.preview);
      return list.filter((a) => a.id !== id);
    });
  }, []);

  const clear = useCallback(() => {
    setItems((list) => {
      for (const a of list) URL.revokeObjectURL(a.preview);
      return [];
    });
    live.current.clear();
  }, []);

  useEffect(() => () => live.current.clear(), []);

  const pending = items.some((a) => !a.uploadId && !a.error);
  const uploads = items.flatMap((a) => (a.uploadId ? [a.uploadId] : []));
  return { items, add, remove, clear, pending, uploads };
}

function size(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function AttachmentStrip({
  items,
  onRemove,
}: {
  items: Attachment[];
  onRemove: (id: string) => void;
}) {
  if (items.length === 0) return null;
  return (
    <div className="r-attach-strip" data-noswipe>
      {items.map((a) => (
        <span
          key={a.id}
          className="r-thumb"
          data-error={a.error ? "true" : undefined}
        >
          <img src={a.preview} alt={a.name} />
          <span className="r-thumb-meta">
            {a.error ? "failed" : a.uploadId ? size(a.bytes) : "sending…"}
          </span>
          <button
            type="button"
            className="r-thumb-remove"
            aria-label={`Remove ${a.name}`}
            onClick={() => onRemove(a.id)}
          >
            <Icon name="close" size={11} stroke={3} />
          </button>
        </span>
      ))}
      <span className="r-meta">
        {items.find((a) => a.error)?.error ??
          "Copied to the desktop; the agent gets their path."}
      </span>
    </div>
  );
}

type Source = {
  key: string;
  label: string;
  icon: IconName;
  capture?: boolean;
};

const SOURCES: Source[] = [
  { key: "camera", label: "Camera", icon: "camera", capture: true },
  { key: "gallery", label: "Gallery", icon: "image" },
  { key: "screenshot", label: "Screenshot", icon: "screenshot" },
  { key: "file", label: "File", icon: "file" },
];

/** Camera, gallery, screenshot or file, through the system file chooser. */
export function AttachSheet({
  onFiles,
  onClose,
  anyFile = false,
  note = "Images are scaled to 2000 px before they are sent.",
}: {
  onFiles: (files: FileList | null) => void;
  onClose: () => void;
  /** "File" picks any type, not only images. */
  anyFile?: boolean;
  note?: string;
}) {
  return (
    <Overlay label="Attach" placement="bottom" onClose={onClose}>
      <div className="r-attach-grid">
        {SOURCES.map((source) => (
          <label key={source.key} className="r-attach-source">
            <Icon name={source.icon} size={22} />
            {source.label}
            <input
              type="file"
              {...(anyFile && source.key === "file"
                ? {}
                : { accept: "image/*" })}
              multiple={!source.capture}
              {...(source.capture ? { capture: "environment" } : {})}
              className="r-visually-hidden"
              onChange={(event) => {
                onFiles(event.target.files);
                event.target.value = "";
                onClose();
              }}
            />
          </label>
        ))}
      </div>
      <p className="r-meta r-center">{note}</p>
    </Overlay>
  );
}
