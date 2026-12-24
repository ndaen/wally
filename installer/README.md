# wally-app

Installs [Wally](https://github.com/ndaen/wally), a Mac app that shows and drives your Claude Code sessions.

```sh
npx wally-app
```

Requirements: a Mac with Apple Silicon, macOS 13 or later, Node.js 20 or later, and
[Claude Code](https://code.claude.com/docs/en/setup) signed in (`claude auth login`).
The app and its messages are in French.

The command downloads the latest release from GitHub, checks its ed25519 signature, copies `Wally.app` to
`/Applications` and opens it. It has no dependency and no install script, and never asks for your password.
Wally then updates itself. To uninstall, move `Wally.app` to the Trash.

Wally is an independent project, not affiliated with Anthropic.
