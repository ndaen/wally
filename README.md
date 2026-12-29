<p align="center">
  <img src="build/icon.png" width="140" alt="Wally">
</p>

<h1 align="center">Wally</h1>

<p align="center">
  <b>Your Claude Code sessions, in a Mac app.</b><br>
  The same sessions as the terminal — formatted chat, files in tabs, live subagents you can stop.
</p>

<p align="center">
  <img src="docs/images/main.png" width="900" alt="Wally: sessions on the left, a conversation with subagent cards in the middle, project files on the right">
</p>

Wally reads the sessions that the Claude Code CLI writes in `~/.claude/projects/` and shows them as a
proper app: a flat list of every session across your projects, a readable chat with collapsible thinking
and tool cards, the project's files in read-only tabs, and every subagent as a live, nested card.

It is **not a terminal**. You can still drive Claude from Wally's prompt bar, and switch back and forth
with the terminal at any time: both write to the same session file.

## Features

- **Every session, one list** — all projects, newest first, with live status (running in Wally, running
  in the terminal, waiting for you, done). Rename, archive, search titles and full content.
- **Readable conversations** — Markdown (GFM, code, Mermaid), collapsible thinking, tool cards for
  Read / Edit (with diffs) / Write / Bash / Grep / Todo / Web, grouped tool runs, compaction on one line.
  Long sessions stay smooth (virtualized). Commands (inline code or shell blocks) get hover buttons: copy,
  or `!` to prefill the prompt bar with `!command` (never run for you).
- **Files, read-only** — the project tree, fuzzy file search (⌘P), IDE-like tabs, syntax-highlighted
  viewer with search, rendered Markdown, images and PDFs, quick look (space), Git changes and diffs.
  Paths in the chat open the file at the right line.
- **Drive Claude** — prompt bar with model, effort and permission mode, attachments, `@` files, `/`
  commands, a queue, history and drafts. Permission requests, questions and plans show up above the bar
  and can wait as long as you need. Stop with Esc.
- **Edit a past message** — resend an earlier message with a new text: it opens a new session branched just
  before it, and the original session stays untouched.
- **Branch from any reply** — "Repartir d'ici" under a reply sends your next message in a new session that keeps
  everything up to that reply. Branches show indented under their source in the session list, and fold.
- **Side questions** — `/btw <question>` (or ⌥↵) asks Claude something in a throwaway side panel: nothing
  is added to the conversation.
- **Export** — save a conversation as HTML, Markdown or JSON.
- **Subagents as first-class citizens** — each agent is a live card (type, prompt, model, status,
  timer, steps), nested inside its parent. An **Agents** panel lists them all with their full thread, a
  strip shows background tasks, and stopping an agent really stops its processes.
- **Same folder, one click** — from a session, open the Terminal in its folder, or start a new session there
  (⌘⇧N).
- **Open an HTML file in your browser** — right-click it in the Files column or in the chat, use the button of
  its tab, or ⌘K.
- **Publish a page (optional)** — with the Linky CLI installed, right-click an HTML file or a folder in
  the Files column, or an HTML file linked in the chat, or use the Publish button of an HTML file's tab
  (also in ⌘K), and get a shareable URL: duration, generated password, update or remove an already
  published page. Without Linky, none of this appears.
- **Command palette (⌘K)** — actions, sessions (by title or content) and project files in one place.
- **Desktop notifications** — when Claude is waiting for you or has finished, only when Wally is not in
  front. The Dock badge counts the sessions waiting for an answer. Nothing shows up? Allow Wally in System
  Settings > Notifications (Wally's settings have a button for it).
- **Respects your setup** — your `CLAUDE.md`, hooks, agents, skills and MCP servers apply exactly as in
  the terminal, because Wally drives your own `claude` CLI.

<p align="center">
  <img src="docs/images/agents.png" width="440" alt="The Agents panel and a nested subagent card">
  <img src="docs/images/palette.png" width="440" alt="The command palette">
</p>

<p align="center">
  <img src="docs/images/files.png" width="440" alt="A project file open in a read-only tab, next to the chat">
  <img src="docs/images/composer.png" width="440" alt="A permission request above the prompt bar">
</p>

> The interface is in French.

## Install

```sh
npx wally-app
```

This downloads the latest release, checks its signature, copies `Wally.app` to `/Applications` and opens it.
Wally then updates itself. To uninstall, move `Wally.app` to the Trash; your sessions belong to Claude Code
and stay where they are.

You need:

- a Mac with Apple Silicon, on macOS 13 or later;
- [Node.js](https://nodejs.org) 20 or later, for the `npx` command only;
- [Claude Code](https://code.claude.com/docs/en/setup), installed and signed in (`claude auth login`). If
  something is missing, Wally tells you which command to run.

Wally is not signed with an Apple Developer ID. A Mac managed by a company may refuse to open it.

### Which sign-in works

Wally has no sign-in of its own: it runs your installed Claude Code, which uses your own account. Wally never
asks for, reads or stores your Claude credentials.

| Claude Code sign-in | In Wally |
|---|---|
| Your account, through `claude auth login` | Works (tested with a Pro plan) |
| `CLAUDE_CODE_OAUTH_TOKEN` | Works if apps launched from the Dock see the variable |
| `ANTHROPIC_API_KEY` exported in your shell profile | Not seen by apps launched from the Dock |
| Bedrock, Vertex or Foundry variables | Not supported |

Wally looks for `claude` in the usual install folders, then asks your login shell (nvm, Volta…).

### Build from source

Needs Node.js 22 or later.

```sh
git clone https://github.com/ndaen/wally.git
cd wally
npm install
npx install-electron      # downloads the Electron binary
npm run install-app       # builds Wally and copies it to /Applications
```

`npm run install-app` refuses to run while Wally is open; quit it first (⌘Q).

## How it works

```
Main process (Node, Electron)                       Window (React)
├─ sessions   SDK listSessions / getSessionMessages ├─ Sessions sidebar
│             + subagent files, fs.watch, registry  ├─ Tabs: Chat | files…
├─ runner     Claude Agent SDK query() per session  ├─ Chat (messages, tool cards, agents)
├─ files      tree, read, ripgrep, git status/diff  ├─ Prompt bar + requests
└─ ipc        typed bridge (preload) ──────────────►└─ Files / Agents column
```

- **One source of truth**: the CLI's own session files in `~/.claude/projects/`. Wally never keeps a
  database; history and live updates go through the same renderer.
- **Driving Claude**: the [Claude Agent SDK](https://docs.anthropic.com/en/docs/claude-code/sdk) in the
  main process, pointed at your installed `claude` CLI, with your user, project and local settings.
- **Terminal sessions**: followed live through their files and the CLI's session registry
  (`~/.claude/sessions/`). Wally refuses to send into a session that the terminal currently holds.
- **Privacy**: everything stays on your Mac. Wally has no server and no telemetry; the network
  traffic is your own CLI talking to Anthropic, and the update check on GitHub.

## Development

| Goal | Command |
|---|---|
| Dev with hot reload | `npm run dev` |
| Build | `npm run build` |
| Package (`dist/mac-arm64/Wally.app`) | `npm run package` |
| Unit tests (Vitest) | `npm test` |
| End-to-end tests (Playwright + Electron, fixtures) | `npm run test:e2e` |
| Lint / format (Biome) | `npm run lint` / `npm run format` |
| Typecheck | `npm run typecheck` |

Stack: Electron, React, TypeScript, Vite, Tailwind, CodeMirror 6, Shiki, react-markdown.
Development and test instances use their own data folder, never the installed app's. Tests that start a
real Claude session are skipped unless `WALLY_E2E_REAL=1` (they use the `haiku` model and a temporary
config folder).

The design notes, plan and lessons learned (in French) are in [`docs/`](docs/) and
[`CLAUDE.md`](CLAUDE.md); [`spikes/`](spikes/) holds the throwaway experiments that validated each
technical choice against the real SDK.

## License

[MIT](LICENSE). Wally is an independent project, not affiliated with or endorsed by Anthropic.
