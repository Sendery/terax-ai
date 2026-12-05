<div align="center">
  <img src="public/logo.png" width="128" height="128" alt="Pi-Terax" />
  <h1>Pi-Terax</h1>

  <p><strong>A terminal workspace where coding agents, diagrams and your own tools share one window.</strong></p>

  <p>
    <a href="https://github.com/Sendery/terax-ai/releases">Releases</a>
    ·
    <a href="https://github.com/Sendery/terax-ai/blob/qa/docs/README.md">Docs</a>
    ·
    <a href="https://github.com/Sendery/terax-ai/blob/qa/docs/agent-control.md">Agent control</a>
  </p>
</div>

<p align="center">
  <strong>English</strong> |
  <a href="docs/readme/README.es.md">Español</a>
</p>

---

> The current code and documentation live on the [`qa`](https://github.com/Sendery/terax-ai/tree/qa) branch; `main` still holds the older fork base.

Pi-Terax is a desktop terminal built on Tauri 2, Rust and React 19. It runs your shells on a native PTY with a GPU terminal engine, and around them it adds what you need when several coding agents work at once: an AI chat that drives the CLI agents you already have, a live map of what each agent is doing, scheduled agent runs, diagrams and drawings, a reader that speaks, and remote access from a phone.

Every feature and command-palette command is also available to agents through the MCP server (`terax --mcp`) and the Pi-Terax extension, so an agent can operate the app as you do.

Pi-Terax is a fork of [Terax](https://github.com/crynta/terax-ai) by crynta. See [Credits and license](#credits-and-license).

![Pi-Terax with a split terminal, the file explorer, notes for the tab and the AI input bar](docs/readme/images/overview.png)

## Contents

- [Agents in the terminal](#agents-in-the-terminal)
- [Agent Flow and the agent monitor](#agent-flow-and-the-agent-monitor)
- [AI chat](#ai-chat)
- [Control by agents](#control-by-agents)
- [GraphX diagrams](#graphx-diagrams)
- [Mermaid and PlantUML](#mermaid-and-plantuml)
- [Drawings](#drawings)
- [Reader and read-along speech](#reader-and-read-along-speech)
- [Source control and branch review](#source-control-and-branch-review)
- [Scheduled tasks and watches](#scheduled-tasks-and-watches)
- [Spaces, linked tabs and notes](#spaces-linked-tabs-and-notes)
- [Remote access and the Android companion](#remote-access-and-the-android-companion)
- [Also included](#also-included)
- [Install](#install)
- [Build from source](#build-from-source)

## Agents in the terminal

Run Claude Code, Codex, Pi, Copilot CLI or Antigravity (`agy`) in any pane. Pi-Terax detects which agent runs in each terminal and reports when it needs you.

- **Rich notifications.** Permission requests, questions, finished turns and errors reach the bell and macOS notifications, attributed to the pane that raised them. Claude Code reports through hooks that Pi-Terax installs, the other CLIs through standard terminal alerts. Events about the tab you are looking at are not repeated. See [agent notifications](https://github.com/Sendery/terax-ai/blob/qa/docs/agent-notifications.md).
- **Private terminals.** A private pane is never read, listed or captured by an agent.
- **Linked tabs.** Put two tabs of a space side by side, for example a file and the terminal where an agent works on it, and keep them together as one view.

![An editor tab linked to a terminal tab running two Claude Code sessions](docs/readme/images/agents-linked-tabs.png)

## Agent Flow and the agent monitor

**Agent Flow** draws every agent session as a live map: agents and subagents, their replies and prompts in speech bubbles, tool calls beside the agent that made them, and delegation and return along their links. Scheduled tasks and watches appear in the same map. A timeline at the bottom replays a session. Agent Flow opens as a tab or in its own window. See [Agent Flow](https://github.com/Sendery/terax-ai/blob/qa/docs/agent-flow.md).

The **agent monitor** beside it lists the agents that are working or waiting, with their subagents and their last notification. The **session history** panel shows the transcript of the focused agent as a git-style graph, rewinds included as branches. See [session history](https://github.com/Sendery/terax-ai/blob/qa/docs/session-graph.md).

![Agent Flow showing a Claude Code session delegating to two subagents, next to the agent monitor](docs/readme/images/agent-flow.png)

## AI chat

The chat panel floats, docks left or right, or grows out of the input bar at the bottom. It sees the active terminal: its directory, recent commands and output.

- **CLI providers with no API key.** Claude Code, Codex, Cursor Agent, OpenCode, Pi, Antigravity and GitHub Copilot work as chat models through their own login. See [keyless CLI composer](https://github.com/Sendery/terax-ai/blob/qa/docs/keyless-cli-composer.md).
- **API and local models.** OpenAI, Anthropic, Google, xAI, Groq, Cerebras, DeepSeek, Mistral, OpenRouter and any OpenAI-compatible endpoint, plus LM Studio, MLX or Ollama for local models. Keys stay in the OS keychain.
- **Pi-Terax Agente.** A built-in agent that organizes tabs, classifies them by colour, manages notes and builds interactive diagrams of a system. See [Pi-Terax Agente and GraphX](https://github.com/Sendery/terax-ai/blob/qa/docs/pi-terax-agent-graphx.md).
- **Composer.** `@` attaches files, `#` inserts snippets and commands, `!command` runs a shell command and shows its output to the agent, `!!command` runs it hidden from the agent. `/new` and `/compact` manage the conversation.
- **Local dictation.** Speak into the composer. Transcription runs on this machine with a model Pi-Terax installs, or with OpenAI, Groq or a Whisper.cpp server. See [dictation](https://github.com/Sendery/terax-ai/blob/qa/docs/dictation.md).

## Control by agents

Every feature and command-palette command is available to agents through the MCP server and the Pi-Terax extension:

- **`terax --mcp`** is the Pi-Terax binary serving MCP over stdio. Claude Code, Codex, Cursor, OpenCode and Antigravity connect to it, and the Pi-Terax button next to the chat's agent picker registers it with each installed CLI in one click.
- **The Pi-Terax extension** gives the Pi coding agent the same commands, plus a development skill for working on Pi-Terax itself.

With them an agent can open and split terminals, read and type into panes that are not private, open files, diffs and diagrams, manage spaces, tabs, notes, tasks and watches, draw and convert Excalidraw drawings, write GraphX in Mermaid or PlantUML, change the theme, drive the AI chat, and capture a PNG of any part of the window without screen-recording permission. `palette.list` and `palette.run` reach every command-palette entry and keyboard shortcut, and `terax_inspect action=guide` returns a manual of the whole app generated from the command catalog, so an agent learns what Pi-Terax can do before it acts. Both talk to the running app over an authenticated local bridge. See [agent control](https://github.com/Sendery/terax-ai/blob/qa/docs/agent-control.md) and [Pi-Terax](https://github.com/Sendery/terax-ai/blob/qa/docs/pi-terax.md).

## GraphX diagrams

GraphX documents are interactive diagrams that live in a tab or in a panel docked beside a terminal: nodes grouped in lanes and frames, animated edges, sequence flows that play step by step, guided tours, search and a minimap. Agents create and update them through the same commands, with revision checks so two writers never overwrite each other. The engine is [Sendery/graphx](https://github.com/Sendery/graphx), bundled and offline. See [GraphX engine](https://github.com/Sendery/terax-ai/blob/qa/docs/graphx-engine.md).

![A GraphX diagram of a small service, with lanes, a datastore and an alert path](docs/readme/images/graphx.png)

## Mermaid and PlantUML

Mermaid source opens in an editor with a live preview side by side, rendered by GraphX. Flowcharts and sequence diagrams also have a visual mode: drag nodes, reorder participants and edit them with forms, while the source stays editable text. Select Mermaid anywhere in Pi-Terax, right-click and open it in the editor. A GraphX document can also be written in Mermaid or PlantUML instead of JSON. Markdown, HTML and `.graphx` files offer the same Raw, Rendered and Side by side views. See [Mermaid diagrams](https://github.com/Sendery/terax-ai/blob/qa/docs/mermaid-diagrams.md) and [renderable views](https://github.com/Sendery/terax-ai/blob/qa/docs/renderable-views.md).

![A Mermaid sequence diagram with its source on the left and the rendered diagram on the right](docs/readme/images/mermaid.png)

## Drawings

A drawing tab is an [Excalidraw](https://excalidraw.com) canvas: freehand sketches, boxes, arrows, frames and images. It saves itself while you draw, exports images, imports Mermaid and GraphX as editable shapes, and opens a drawing as a Mermaid or GraphX tab. See [drawings](https://github.com/Sendery/terax-ai/blob/qa/docs/drawings.md).

![An Excalidraw wireframe of a status page in a drawing tab](docs/readme/images/drawing.png)

## Reader and read-along speech

The Reader reads a text aloud with a local voice and highlights each word as it is spoken. It opens docked under the tab you are working in, keeps the position, bookmarks and pauses of each document, and exports the reading as one audio file. Open it from the right-click menu of any terminal, editor or Markdown view, or with `terax-read notes.md` in a Pi-Terax terminal. Speech is synthesized on your machine by an engine you choose to install, and nothing is sent anywhere. See [Reader](https://github.com/Sendery/terax-ai/blob/qa/docs/reader.md) and [text to speech](https://github.com/Sendery/terax-ai/blob/qa/docs/tts.md).

![A Markdown document with the Reader docked below it](docs/readme/images/reader.png)

## Source control and branch review

The Source Control panel stages, commits and pushes, with a commit graph and comparisons between any two revisions. **Review branch** compares the current branch with the branch it would merge into, from the merge base as a pull request does, commit by commit or as a whole, without pushing anything. See [branch review](https://github.com/Sendery/terax-ai/blob/qa/docs/branch-review.md).

![The Source Control panel next to a diff of an unstaged change](docs/readme/images/source-control.png)

![A branch review comparing a feature branch with main, two commits ahead](docs/readme/images/branch-review.png)

## Scheduled tasks and watches

**Scheduled tasks** wake an agent with a prompt you wrote once, on a schedule or on demand. A task runs headless or in a terminal tab you can take over, drives Pi, Claude Code or Codex, and either keeps one session so context accumulates or starts fresh each run. See [scheduled tasks](https://github.com/Sendery/terax-ai/blob/qa/docs/scheduled-tasks.md).

A **watch** runs a shell command on an interval and reacts only when its output changes: a notification, a message to the AI chat, or a silent record. Following a pull request or a deploy costs no agent turns while nothing happens. See [watches](https://github.com/Sendery/terax-ai/blob/qa/docs/agent-control.md#watches).

![The scheduled tasks panel with three paused tasks for Pi, Claude Code and Codex](docs/readme/images/scheduled-tasks.png)

## Spaces, linked tabs and notes

- **Spaces** group tabs by project, each with its own root directory, and restore tabs, working directories and split layouts across launches. A paired remote Pi-Terax appears as a space too.
- **Notes** belong to a tab: paste a link (GitHub, Jira, Notion, Figma, Obsidian) or type a note. The panel docks or floats in its own window.
- **Linked tabs** keep two tabs of a space side by side, as in the screenshot under [Agents in the terminal](#agents-in-the-terminal).

## Remote access and the Android companion

Remote access lets a phone, or another Pi-Terax, reach a running instance through a WireGuard tunnel ([tailcat](https://github.com/tailscale/tailcat)) with no account and no open port. It is off until you turn it on in Settings > Remote access.

- **Android companion.** List the desktop's terminals, read and type into them with a key bar that sends keys as the desktop keyboard does, attach files, see which agents are working, follow Agent Flow, and listen to the Reader with the screen off. The desktop serves the phone's interface, so it always matches the desktop's version. See [remote access](https://github.com/Sendery/terax-ai/blob/qa/docs/remote-access.md) and [companion UI](https://github.com/Sendery/terax-ai/blob/qa/docs/remote-companion-ui.md).
- **Remote peers.** Pair two desktops and one shows the other as a space. Its terminals behave like local panes, with their own scrollback, selection and search. See [remote peers](https://github.com/Sendery/terax-ai/blob/qa/docs/remote-peers.md).

## Also included

- Terminal engine based on libghostty-vt with WebGL2 rendering, command blocks, inline images, OSC 8 links and shell integration for zsh, bash, fish and PowerShell.
- CodeMirror 6 editor with AI edit diffs that you accept or reject hunk by hunk, optional language servers and Vim mode.
- Web preview of local dev servers in a tab.
- Themes, background images and separate editor themes.
- One Full Disk Access grant instead of repeated macOS permission prompts. See [macOS permissions](https://github.com/Sendery/terax-ai/blob/qa/docs/macos-permissions.md).

## Install

Development builds are published as pre-releases on [Sendery/terax-ai releases](https://github.com/Sendery/terax-ai/releases). Each release has:

| File | For |
| --- | --- |
| `Pi-Terax_<version>_<commit>_apple_silicon.dmg` | macOS on Apple Silicon |
| `Pi-Terax_<version>_<commit>_intel.dmg` | macOS on Intel |
| `Pi-Terax-Companion_<version>.apk` | The Android companion app |
| `pi-terax-extension_<version>.tgz` | The Pi-Terax extension for the Pi coding agent |

Until 0.9.0-dev.35 a single DMG covered both architectures.

**macOS.** Open the DMG and drag Pi-Terax to Applications. Builds are signed ad hoc and are not notarized by Apple, so macOS blocks the first launch: open **System Settings > Privacy & Security** and choose **Open Anyway**.

**Android.** Install the APK, or scan the QR code in **Settings > Remote access** on the desktop, which points to the APK of the same version. The app is a development build signed with a debug key, so installs from the browser must be allowed. There is no iPhone build yet.

**Pi-Terax extension.** The update dialog in the app offers the extension that matches your version, with the install commands for your system. To install it by hand on macOS or Linux:

```bash
dest="$HOME/.pi/extensions/pi-terax-extension"
rm -rf "$dest" && mkdir -p "$dest"
tar -xzf pi-terax-extension_<version>.tgz -C "$dest" --strip-components=1
(cd "$dest" && npm install --omit=dev)
pi install "$dest"
```

**MCP.** Click the Pi-Terax button next to the chat's agent picker to register `terax --mcp` with every installed CLI, or register it yourself, for example `claude mcp add terax -- /Applications/Pi-Terax.app/Contents/MacOS/terax --mcp`.

## Build from source

Prerequisites: Rust (stable), Node 20 or later, [pnpm](https://pnpm.io) and the [Tauri prerequisites](https://tauri.app/start/prerequisites/) for your platform.

```bash
pnpm install
pnpm tauri dev          # development
pnpm tauri build        # production bundle
pnpm build:sandbox      # a sandbox build that runs beside the installed app
```

Checks:

```bash
pnpm lint
pnpm check-types
pnpm test
node scripts/with-zig.mjs --native-core -- cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --locked -- -D warnings
node scripts/with-zig.mjs --native-core -- cargo test --manifest-path src-tauri/Cargo.toml --locked
```

[TERAX.md](https://github.com/Sendery/terax-ai/blob/qa/TERAX.md) describes the architecture and the conventions for changes. [Local releases](https://github.com/Sendery/terax-ai/blob/qa/docs/local-releases.md) covers signing and publishing.

## Credits and license

Pi-Terax is a fork of [Terax](https://github.com/crynta/terax-ai), the open-source terminal by [crynta](https://github.com/crynta). The terminal core, editor, explorer, source control and AI side panel come from Terax. Pi-Terax adds the agent, diagram, speech and remote features described here.

Licensed under the Apache License 2.0, like Terax. See [LICENSE](LICENSE).
