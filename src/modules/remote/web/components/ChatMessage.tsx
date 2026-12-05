import type { RemoteChatMessage } from "@/modules/remote/lib/protocol";
import { Icon } from "@/modules/remote/web/components/Icon";
import {
  type MessageBlock,
  messageBlocks,
  sourceHost,
  toolStatus,
} from "@/modules/remote/web/lib/chat";
import { useLongPress } from "@/modules/remote/web/lib/hooks";
import { type AudioState, clock } from "@/modules/remote/web/lib/useAudio";
import { lazy, Suspense } from "react";

// The Markdown stack loads with the first reply, not with the page: the page
// comes over the tunnel and the chat may never be opened.
const Markdown = lazy(() =>
  import("@/modules/remote/web/components/Markdown").then((m) => ({
    default: m.Markdown,
  })),
);

type Props = {
  message: RemoteChatMessage;
  author: string;
  audio: AudioState;
  canWrite: boolean;
  /** The reply is still being written. */
  streaming: boolean;
  onMenu: (message: RemoteChatMessage) => void;
  onApprove: (approvalId: string, approved: boolean) => void;
  onToggleAudio: () => void;
};

function ImagesPlaceholder({ count }: { count: number }) {
  return (
    <span
      className="r-img-ph"
      role="img"
      aria-label={`${count} attached ${count === 1 ? "image" : "images"}`}
    >
      <Icon name="image" size={22} />
      {count > 1 ? <span>{count}</span> : null}
    </span>
  );
}

function FileChip({
  name,
  mediaType,
}: {
  name: string | null;
  mediaType: string;
}) {
  return (
    <span className="r-file-chip">
      <Icon name="file" size={15} />
      <span className="r-ellipsis">{name ?? mediaType}</span>
    </span>
  );
}

/** One assistant block; the tool row carries its approval buttons. */
function AssistantBlock({
  block,
  streaming,
  canWrite,
  onApprove,
}: {
  block: MessageBlock;
  streaming: boolean;
  canWrite: boolean;
  onApprove: Props["onApprove"];
}) {
  switch (block.kind) {
    case "text":
      return (
        <div className="r-bubble-text">
          <Suspense fallback={<div className="r-md-pending">{block.text}</div>}>
            <Markdown text={block.text} streaming={streaming} />
          </Suspense>
        </div>
      );
    case "reasoning":
      return (
        <details className="r-reasoning" data-noswipe>
          <summary>
            <Icon name="chevr" size={13} />
            Reasoning
          </summary>
          <div className="r-reasoning-text">{block.text}</div>
        </details>
      );
    case "images":
      return <ImagesPlaceholder count={block.count} />;
    case "file":
      return (
        <div className="r-bubble-files">
          <FileChip name={block.name} mediaType={block.mediaType} />
        </div>
      );
    case "sources":
      return (
        <div className="r-sources" data-noswipe>
          <div className="r-meta">Sources</div>
          <div className="r-sources-row">
            {block.sources.map((source, i) => (
              <a
                key={source.url}
                className="r-source"
                href={source.url}
                target="_blank"
                rel="noopener noreferrer"
                title={source.url}
                onClick={(event) => event.stopPropagation()}
              >
                <span className="r-source-n">{i + 1}</span>
                <span className="r-ellipsis">
                  {source.title ?? sourceHost(source.url)}
                </span>
              </a>
            ))}
          </div>
        </div>
      );
    case "tool": {
      const status = toolStatus(block.state);
      return (
        <div className="r-tool" data-tone={status.tone}>
          <span className="r-tool-bar" aria-hidden="true" />
          <span className="r-tool-text">
            <span className="r-tool-title">
              <strong>{block.name}</strong>
              <span className="r-tool-state">{status.label}</span>
            </span>
            {block.summary ? (
              <span className="r-tool-summary">{block.summary}</span>
            ) : null}
            {block.error ? (
              <span className="r-tool-error">{block.error}</span>
            ) : null}
          </span>
          {block.approvalId && canWrite ? (
            <span className="r-tool-actions">
              <button
                type="button"
                className="r-pill"
                onClick={(event) => {
                  event.stopPropagation();
                  onApprove(block.approvalId as string, false);
                }}
              >
                Deny
              </button>
              <button
                type="button"
                className="r-pill r-pill-primary"
                onClick={(event) => {
                  event.stopPropagation();
                  onApprove(block.approvalId as string, true);
                }}
              >
                Approve
              </button>
            </span>
          ) : null}
        </div>
      );
    }
  }
}

/** One message of the Pi-Terax chat; hold an assistant bubble for actions. */
export function ChatMessage(props: Props) {
  const { message, audio } = props;
  const press = useLongPress(() => props.onMenu(message));
  const blocks = messageBlocks(message);
  const mine = message.role === "user";
  const playing = audio.key === message.id;

  if (mine)
    return (
      <div className="r-msg r-msg-user">
        {blocks.map((block) =>
          block.kind === "images" ? (
            <ImagesPlaceholder key={block.key} count={block.count} />
          ) : block.kind === "file" ? (
            <FileChip
              key={block.key}
              name={block.name}
              mediaType={block.mediaType}
            />
          ) : block.kind === "text" ? (
            <span key={block.key} className="r-bubble-user">
              {block.text}
            </span>
          ) : null,
        )}
      </div>
    );

  const { consumed, ...handlers } = press;
  return (
    <div className="r-msg r-msg-ai">
      {/* biome-ignore lint/a11y/useSemanticElements: a bubble that also holds buttons cannot be a button. */}
      <div
        className="r-bubble-ai"
        role="button"
        tabIndex={0}
        aria-label={`Reply from ${props.author}. Hold for read aloud, Reader or copy`}
        {...handlers}
        onClick={() => {
          consumed();
        }}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key === "Enter" || event.key === "ContextMenu")
            props.onMenu(message);
        }}
      >
        <div className="r-bubble-author">{props.author}</div>
        {blocks.map((block) => (
          <AssistantBlock
            key={block.key}
            block={block}
            streaming={props.streaming}
            canWrite={props.canWrite}
            onApprove={props.onApprove}
          />
        ))}
        {playing ? (
          <div className="r-player">
            <button
              type="button"
              className="r-round r-small r-primary"
              aria-label={audio.playing ? "Pause" : "Play"}
              disabled={audio.loading}
              onClick={(event) => {
                event.stopPropagation();
                props.onToggleAudio();
              }}
            >
              <Icon name={audio.playing ? "pause" : "play"} size={12} />
            </button>
            <span className="r-progress" aria-hidden="true">
              <span
                style={{
                  width: `${audio.durationMs ? (audio.positionMs / audio.durationMs) * 100 : 0}%`,
                }}
              />
            </span>
            <span className="r-meta r-mono">
              {audio.loading
                ? "Preparing…"
                : audio.error
                  ? audio.error
                  : `${clock(audio.positionMs)} / ${clock(audio.durationMs)}`}
            </span>
          </div>
        ) : null}
      </div>
    </div>
  );
}
