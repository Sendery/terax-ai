import type { RemoteChatState } from "@/modules/remote/lib/protocol";
import { Icon, type IconName } from "@/modules/remote/web/components/Icon";
import { Overlay } from "@/modules/remote/web/components/Overlay";
import { agentInitial } from "@/modules/remote/web/lib/chat";

type Action = {
  icon: IconName;
  label: string;
  detail: string;
  run: () => void;
  disabled?: boolean;
};

/** The centred menu of an assistant reply: read it, open it, copy it. */
export function BubbleMenu({
  author,
  excerpt,
  actions,
  onClose,
}: {
  author: string;
  excerpt: string;
  actions: Action[];
  onClose: () => void;
}) {
  return (
    <Overlay label="Reply actions" onClose={onClose} className="r-menu-modal">
      <div className="r-menu-excerpt">
        <div className="r-bubble-author">{author}</div>
        <div className="r-clamp-3">{excerpt}</div>
      </div>
      <div role="menu">
        {actions.map((action) => (
          <button
            key={action.label}
            type="button"
            role="menuitem"
            className="r-menu-item"
            disabled={action.disabled}
            onClick={() => {
              onClose();
              action.run();
            }}
          >
            <span className="r-menu-icon">
              <Icon name={action.icon} size={19} />
            </span>
            <span className="r-menu-text">
              <strong>{action.label}</strong>
              <span>{action.detail}</span>
            </span>
          </button>
        ))}
      </div>
      <button type="button" className="r-menu-cancel" onClick={onClose}>
        Cancel
      </button>
    </Overlay>
  );
}

/** Agent and model of the desktop's Pi-Terax, without leaving the chat. */
export function AgentMenu({
  state,
  desktopName,
  canWrite,
  onAgent,
  onModel,
  onNewChat,
  onClose,
}: {
  state: RemoteChatState;
  desktopName: string;
  canWrite: boolean;
  onAgent: (agentId: string) => void;
  onModel: (modelId: string) => void;
  onNewChat: () => void;
  onClose: () => void;
}) {
  const providers = [...new Set(state.models.map((m) => m.provider))];
  return (
    <Overlay
      label="Agent and model of Pi-Terax"
      placement="bottom"
      onClose={onClose}
      className="r-agent-menu"
    >
      <div className="r-meta">Agents of {desktopName}</div>
      <fieldset aria-label="Agent" className="r-agent-list">
        {state.agents.length === 0 ? (
          <p className="r-meta">The desktop lists no agents.</p>
        ) : null}
        {state.agents.map((agent) => {
          const selected = agent.id === state.agentId;
          return (
            <button
              key={agent.id}
              type="button"
              aria-pressed={selected}
              className="r-agent-row"
              disabled={!canWrite}
              onClick={() => onAgent(agent.id)}
            >
              <span className="r-agent-initial">
                {agentInitial(agent.name)}
              </span>
              <span className="r-menu-text">
                <strong>{agent.name}</strong>
                <span>{agent.description}</span>
              </span>
              {selected ? <Icon name="check" size={18} stroke={2.4} /> : null}
            </button>
          );
        })}
      </fieldset>
      <div className="r-rule-h" />
      <div className="r-menu-heading">Model</div>
      <fieldset aria-label="Model" className="r-fieldset">
        {providers.map((provider) => (
          <div key={provider}>
            <div className="r-meta">{provider}</div>
            <div className="r-model-row">
              {state.models
                .filter((m) => m.provider === provider)
                .map((model) => (
                  <button
                    key={model.id}
                    type="button"
                    aria-pressed={model.id === state.modelId}
                    className="r-pill"
                    disabled={!canWrite}
                    onClick={() => onModel(model.id)}
                  >
                    {model.label}
                  </button>
                ))}
            </div>
          </div>
        ))}
      </fieldset>
      <div className="r-rule-h" />
      <button
        type="button"
        className="r-menu-item r-compact"
        disabled={!canWrite}
        onClick={() => {
          onClose();
          onNewChat();
        }}
      >
        <span className="r-menu-icon">
          <Icon name="plus" size={18} />
        </span>
        <span className="r-menu-text">
          <strong>New conversation</strong>
        </span>
      </button>
    </Overlay>
  );
}
