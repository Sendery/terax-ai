import type { RemoteChatMessage } from "@/modules/remote/lib/protocol";
import { Icon } from "@/modules/remote/web/components/Icon";
import { messageBlocks } from "@/modules/remote/web/lib/chat";
import { useLongPress } from "@/modules/remote/web/lib/hooks";
import { type AudioState, clock } from "@/modules/remote/web/lib/useAudio";

type Props = {
  message: RemoteChatMessage;
  author: string;
  audio: AudioState;
  canWrite: boolean;
  onMenu: (message: RemoteChatMessage) => void;
  onApprove: (approvalId: string, approved: boolean) => void;
  onToggleAudio: () => void;
};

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
            <span
              key={block.key}
              className="r-img-ph"
              role="img"
              aria-label={`${block.count} attached ${block.count === 1 ? "image" : "images"}`}
            >
              <Icon name="image" size={22} />
              {block.count > 1 ? <span>{block.count}</span> : null}
            </span>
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
          if (event.key === "Enter" || event.key === "ContextMenu")
            props.onMenu(message);
        }}
      >
        <div className="r-bubble-author">{props.author}</div>
        {blocks.map((block) => {
          if (block.kind === "text")
            return (
              <div key={block.key} className="r-bubble-text">
                {block.text}
              </div>
            );
          if (block.kind === "images")
            return (
              <span
                key={block.key}
                className="r-img-ph"
                role="img"
                aria-label="Image"
              >
                <Icon name="image" size={22} />
              </span>
            );
          return (
            <div key={block.key} className="r-tool">
              <span className="r-tool-bar" aria-hidden="true" />
              <span className="r-tool-text">
                <strong>{block.name}</strong>
                <span>{block.summary ?? block.state}</span>
              </span>
              {block.approvalId && props.canWrite ? (
                <span className="r-tool-actions">
                  <button
                    type="button"
                    className="r-pill"
                    onClick={(event) => {
                      event.stopPropagation();
                      props.onApprove(block.approvalId as string, false);
                    }}
                  >
                    Deny
                  </button>
                  <button
                    type="button"
                    className="r-pill r-pill-primary"
                    onClick={(event) => {
                      event.stopPropagation();
                      props.onApprove(block.approvalId as string, true);
                    }}
                  >
                    Approve
                  </button>
                </span>
              ) : null}
            </div>
          );
        })}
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
