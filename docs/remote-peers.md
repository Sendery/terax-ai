# Desktop peers: a remote Terax as a space

One Terax (the **client**) pairs with another (the **host**) through the same
remote bridge the phone uses. The host then appears in the client's Spaces
menu as a space. Switching to it shows the host's tabs, panes and terminals in
the client's own interface: the terminals are drawn from the host's engine
frames, and typing, pasting and scrolling are sent to the host as the same
input events a local pane sends to its engine. Opening, splitting and closing
terminals and tabs run on the host.

## Pairing

1. On the host: Settings > Remote access > **Show a pairing code**, then
   **Copy as text** (`terax://pair?v=1&a=<address>&c=<code>&n=<name>`).
2. On the client: Spaces menu > **Connect a remote Terax…**, paste the text,
   give it a name. The client creates its tailcat client key
   (`tailcat genkey --client`), runs `tailcat forward` to the pairing address
   and posts `/api/pair` with `kind: "desktop"`, exactly as the Android app
   does.
3. The host lists the client under Paired devices as a desktop. **Can type**
   decides whether the client may type and open or close terminals.

The pairing text carries the tailcat address, which embeds a pre-shared key,
so it is pasted rather than typed: there is no rendezvous server to turn it
into a short code.

## Pieces

| Side | Piece | Owner files |
| --- | --- | --- |
| Host | `remote.terminal.attach`, frame mirror, `/api/terminal/<session>/frames` and `/input`, registry write commands for tabs and terminals | `src-tauri/src/modules/remote/server.rs`, `src-tauri/src/modules/pty/` (mirror tap), `src/modules/remote/lib/` |
| Client | Peer store, client key, one `tailcat forward` per peer, proxy commands, frame subscription | `src-tauri/src/modules/remote/peers.rs` (new) |
| Client | Remote spaces in the Spaces menu, the connect dialog, the mirrored workspace (tab strip, pane tree, terminals) | `src/modules/remote-peer/` (new), `src/modules/spaces/SpaceSwitcher.tsx` |

The contract is in `src/modules/remote/lib/protocol.ts` (section "Desktop
peers").

## Commands a desktop peer may send

Everything a phone may send, plus, with **Can type**: `terminal.open`,
`terminal.split`, `terminal.close`, `tab.close`, `tab.focus`, `tab.rename`,
`tab.setColor`, from the app's command registry, and `remote.terminal.attach`.
They act only on public tabs and panes, as the phone's commands do.

## Limits of the first version

- The client draws the host's grid at the host's size; it never resizes the
  host's panes. A smaller client pane scrolls or scales the grid.
- Mouse reporting, selection on the host and links are not forwarded yet;
  selection and copy work locally on the mirrored frame.
- Terax AI chat, Agent Flow, files, git and the Reader of a remote space stay
  on the host; the phone views of those are the reference for a later step.
