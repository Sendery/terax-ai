import type {
  RemoteTerminalAttachResult,
  RemoteTerminalInput,
} from "@/modules/remote/lib/protocol";
import { decodeFrame } from "@/modules/terminal/gl/frameCodec";
import type {
  PaneRect,
  RenderPane,
  TerminalRenderer,
} from "@/modules/terminal/gl/gridRenderer";
import { InputBatcher } from "./inputBatcher";
import {
  type FrameStreamStatus,
  isPeerError,
  type PeerError,
  peerCommand,
  peerErrorMessage,
  peerNative,
} from "./native";

export type RemoteSessionPhase =
  | "attaching"
  | "live"
  | "retrying"
  | "ended"
  | "unavailable";

export type RemoteSessionState = {
  phase: RemoteSessionPhase;
  message: string | null;
  /** The host's grid, from the last frame drawn. */
  grid: { cols: number; rows: number } | null;
};

type Observer = {
  onState: (state: RemoteSessionState) => void;
  /** Input the host refused, such as a read-only device typing. */
  onInputError: (error: PeerError) => void;
  /** The peer is gone for every pane: revoked or disconnected. */
  onPeerLost: (status: FrameStreamStatus) => void;
};

const MAX_REATTACH = 3;

/**
 * One host terminal drawn into one pane of a shared renderer: attach, follow
 * its frames, send its input. The host's grid is drawn at the host's size;
 * this side never resizes it.
 */
export class RemoteSession {
  readonly pane: RenderPane;
  private session: number | null = null;
  private subscription: number | null = null;
  private fullPending = false;
  private disposed = false;
  private reattachments = 0;
  private reattachTimer: ReturnType<typeof setTimeout> | null = null;
  private state: RemoteSessionState = {
    phase: "attaching",
    message: null,
    grid: null,
  };
  readonly input: InputBatcher;

  constructor(
    private readonly peerId: string,
    private readonly leafId: number,
    private readonly renderer: TerminalRenderer,
    private readonly observer: Observer,
  ) {
    this.pane = renderer.addPane({
      onNeedFullFrame: () => this.requestFull(),
      onDrawn: () => {},
      onError: (error) => console.warn("remote terminal: draw failed", error),
    });
    this.input = new InputBatcher(
      async (events) => {
        const session = this.session;
        if (session === null || this.disposed) return;
        await peerNative.input(this.peerId, session, events);
      },
      {
        onError: (error) => {
          if (this.disposed) return;
          this.observer.onInputError(
            isPeerError(error)
              ? error
              : { code: "error", message: peerErrorMessage(error) },
          );
        },
      },
    );
  }

  get grid(): { cols: number; rows: number } | null {
    return this.state.grid;
  }

  start(): void {
    void this.attach();
  }

  send(event: RemoteTerminalInput): void {
    if (this.state.phase === "ended" || this.state.phase === "unavailable")
      return;
    this.input.push(event);
  }

  setRect(rect: PaneRect): void {
    this.renderer.setPaneRect(this.pane, rect);
  }

  setFocused(focused: boolean): void {
    this.renderer.setPaneFocused(this.pane, focused);
  }

  private setState(next: Partial<RemoteSessionState>): void {
    this.state = { ...this.state, ...next };
    if (!this.disposed) this.observer.onState(this.state);
  }

  private async attach(): Promise<void> {
    this.setState({ phase: "attaching", message: null });
    try {
      const attached = await peerCommand<RemoteTerminalAttachResult>(
        this.peerId,
        "remote.terminal.attach",
        { leafId: this.leafId },
      );
      if (this.disposed) return;
      this.session = attached.session;
      this.setState({
        grid: this.state.grid ?? { cols: attached.cols, rows: attached.rows },
      });
      this.fullPending = true;
      const subscription = await peerNative.frames(
        this.peerId,
        attached.session,
        (buffer) => this.receive(buffer),
        (status) => this.onStream(status),
      );
      if (this.disposed) {
        void peerNative.framesStop(subscription).catch(() => {});
        return;
      }
      this.subscription = subscription;
    } catch (error) {
      if (this.disposed) return;
      this.setState({
        phase: "unavailable",
        message: peerErrorMessage(error),
      });
    }
  }

  private onStream(status: FrameStreamStatus): void {
    if (this.disposed) return;
    switch (status.kind) {
      case "live":
        this.reattachments = 0;
        this.setState({ phase: "live", message: null });
        return;
      case "retrying":
        this.setState({ phase: "retrying", message: status.message });
        return;
      case "ended":
        this.subscription = null;
        this.setState({
          phase: "ended",
          message: "This terminal has ended on the remote Terax.",
        });
        return;
      case "denied":
        this.subscription = null;
        this.scheduleReattach(status.message);
        return;
      case "revoked":
      case "offline":
        this.subscription = null;
        this.observer.onPeerLost(status);
        return;
    }
  }

  /** The host stopped serving this session (a restart, a pane made private): attach again. */
  private scheduleReattach(message: string | null): void {
    if (this.reattachments >= MAX_REATTACH) {
      this.setState({
        phase: "unavailable",
        message: message ?? "The remote Terax no longer shares this terminal.",
      });
      return;
    }
    this.reattachments++;
    this.setState({ phase: "retrying", message });
    this.reattachTimer = setTimeout(() => {
      this.reattachTimer = null;
      if (!this.disposed) void this.attach();
    }, 1000 * this.reattachments);
  }

  private receive(buffer: ArrayBuffer): void {
    if (this.disposed) return;
    let frame: ReturnType<typeof decodeFrame>;
    try {
      frame = decodeFrame(buffer);
    } catch (error) {
      console.warn("remote terminal: undecodable frame", error);
      this.requestFull(true);
      return;
    }
    if (frame.full) this.fullPending = false;
    const grid = this.state.grid;
    if (!grid || grid.cols !== frame.cols || grid.rows !== frame.rows)
      this.setState({ grid: { cols: frame.cols, rows: frame.rows } });
    if (this.state.phase !== "live") this.setState({ phase: "live", message: null });
    let result: ReturnType<TerminalRenderer["applyFrame"]>;
    try {
      result = this.renderer.applyFrame(this.pane, frame);
    } catch (error) {
      console.warn("remote terminal: frame not applied", error);
      result = "needs-full";
    }
    // A full frame that cannot apply would only ask for the same full again.
    if (result === "needs-full" && !frame.full) this.requestFull(true);
    else if (result !== "applied") this.renderer.markUndrawn(this.pane);
  }

  /** The renderer lost its baseline: the next poll asks the host for a full frame. */
  requestFull(force = false): void {
    if (this.subscription === null || this.disposed) return;
    if (this.fullPending && !force) return;
    this.fullPending = true;
    void peerNative.framesReset(this.subscription).catch(() => {
      this.fullPending = false;
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.reattachTimer) clearTimeout(this.reattachTimer);
    this.input.dispose();
    const subscription = this.subscription;
    this.subscription = null;
    if (subscription !== null)
      void peerNative.framesStop(subscription).catch(() => {});
    this.renderer.removePane(this.pane);
  }
}
