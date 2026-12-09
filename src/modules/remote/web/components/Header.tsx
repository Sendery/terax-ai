import {
  Icon,
  type IconName,
  isIconName,
} from "@/modules/remote/web/components/Icon";
import { colorValue } from "@/modules/remote/web/lib/colors";
import { useLongPress } from "@/modules/remote/web/lib/hooks";
import { useShell } from "@/modules/remote/web/shell";
import type { CSSProperties, ReactNode } from "react";

type Props = {
  title: string;
  subtitle?: ReactNode;
  /** Leading tile: the desktop's by default. */
  tile?: ReactNode;
  back?: { label: string; run: () => void } | null;
  actions?: ReactNode;
  /** Makes the title a button, with a chevron, that opens this. */
  onTitle?: { label: string; run: () => void };
  /** Holding the tile and title opens this (a terminal's tab settings). */
  onHold?: { label: string; run: () => void } | null;
};

/** The header every view draws: back, a tile, title and status, actions. */
export function ViewHeader({
  title,
  subtitle,
  tile,
  back,
  actions,
  onTitle,
  onHold,
}: Props) {
  const hold = useLongPress(() => onHold?.run());
  const text = (
    <>
      <span className="r-header-title">
        {onTitle ? (
          <>
            <span className="r-ellipsis">{title}</span>
            <Icon name="chev" size={15} />
          </>
        ) : (
          title
        )}
      </span>
      {subtitle ? <span className="r-header-sub">{subtitle}</span> : null}
    </>
  );
  return (
    <header className="r-header">
      {back ? (
        <button
          type="button"
          className="r-icon-btn r-plain"
          aria-label={back.label}
          onClick={back.run}
        >
          <Icon name="back" size={20} />
        </button>
      ) : null}
      {onHold ? (
        // biome-ignore lint/a11y/useSemanticElements: a long press, not a tap, opens it; a button would take the tap.
        <div
          className="r-header-hold"
          role="button"
          tabIndex={0}
          aria-label={onHold.label}
          aria-haspopup="dialog"
          onPointerDown={hold.onPointerDown}
          onPointerMove={hold.onPointerMove}
          onPointerUp={hold.onPointerUp}
          onPointerCancel={hold.onPointerCancel}
          onPointerLeave={hold.onPointerLeave}
          onContextMenu={(event) => {
            event.preventDefault();
            if (!hold.consumed()) onHold.run();
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === "ContextMenu")
              onHold.run();
          }}
        >
          {tile ?? <DesktopTile />}
          <div className="r-header-text">{text}</div>
        </div>
      ) : (
        (tile ?? <DesktopTile />)
      )}
      {onHold ? null : onTitle ? (
        <button
          type="button"
          className="r-header-text r-header-button"
          aria-label={onTitle.label}
          aria-haspopup="dialog"
          onClick={onTitle.run}
        >
          {text}
        </button>
      ) : (
        <div className="r-header-text">{text}</div>
      )}
      {actions}
    </header>
  );
}

export function DesktopTile() {
  const { desktop } = useShell();
  const color = colorValue(desktop.color);
  const icon: IconName = isIconName(desktop.icon) ? desktop.icon : "monitor";
  const initials =
    desktop.icon && !isIconName(desktop.icon) && desktop.icon.length <= 3
      ? desktop.icon
      : null;
  return (
    <span
      className="r-tile"
      style={color ? ({ "--r-tint": color } as CSSProperties) : undefined}
      aria-hidden="true"
    >
      {initials ? (
        <span className="r-tile-initials">{initials}</span>
      ) : (
        <Icon name={icon} size={18} />
      )}
    </span>
  );
}

/** "online · Terax 0.9.0" or what is wrong, with the status dot. */
export function ConnectionLine({ extra }: { extra?: string }) {
  const { connection, hello } = useShell();
  const text = connection.online
    ? [hello ? "online" : "connecting", extra].filter(Boolean).join(" · ")
    : (connection.message ?? "offline");
  return (
    <>
      <span
        className={connection.online ? "r-dot r-ok" : "r-dot r-err"}
        role="img"
        aria-label={connection.online ? "Connected" : "Disconnected"}
      />
      <span className="r-ellipsis">{text}</span>
    </>
  );
}

/** The header of a desktop-level view (Flow, Pestañas). */
export function DesktopHeader({ actions }: { actions?: ReactNode }) {
  const shell = useShell();
  return (
    <ViewHeader
      title={shell.desktop.name}
      subtitle={
        <ConnectionLine
          extra={shell.hello ? `Terax ${shell.hello.version}` : undefined}
        />
      }
      back={
        shell.goHome
          ? { label: "Back to connections", run: shell.goHome }
          : null
      }
      actions={
        <>
          {actions}
          {shell.openSettings ? (
            <IconButton
              icon="settings"
              label="Phone app settings"
              onClick={shell.openSettings}
            />
          ) : null}
        </>
      }
    />
  );
}

export function IconButton({
  icon,
  label,
  onClick,
  pressed,
  disabled,
}: {
  icon: IconName;
  label: string;
  onClick: () => void;
  pressed?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className="r-icon-btn"
      aria-label={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon name={icon} size={18} />
    </button>
  );
}
