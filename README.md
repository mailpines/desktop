# MailPines Desktop

A fast, lightweight, cross-platform native desktop email client built for **[MailPines](https://mailpines.trqsh.uz)** custom-domain workspaces.

Built with **Tauri v2**, **Rust**, **SQLite FTS5**, **React 19**, **TypeScript**, and **Framer Motion**.

---

## Highlights

- **Ultra-lightweight native binary** — ~8 MB installer, ~50 MB RAM, instant startup via Tauri v2 + Rust.
- **Instant `<5ms` offline search** — Messages, headers, and bodies are cached locally in SQLite with FTS5 full-text indexing.
- **OS Keychain security** — Workspace Bearer tokens and per-mailbox passwords are stored exclusively in Windows Credential Manager, macOS Keychain, or Linux Secret Service—never plaintext on disk.
- **Real-time JMAP push (SSE) & System Tray** — Live background push with native OS desktop notifications and unread tray count.
- **Multi-mailbox & Unified Inbox** — Switch across every custom-domain mailbox (`Ctrl+1..9`) or triage everything in one Unified Inbox.
- **Keyboard-first workflow & `Ctrl+K` Command Palette** — `j`/`k` navigate, `c` compose, `r` reply, `f` forward, `e` archive, `s` star, `u` unread, `#` trash, `/` search.
- **Built-in Workspace Control** — Manage mailboxes, inspect custom domain DNS records, restore deleted mailboxes from the **7-day recovery vault**, and revoke active sessions.
- **Smart dark & light HTML reader** — Sandboxed DOMPurify rendering that blends conversational emails into Jet Ink dark mode while preserving styled newsletters on clean paper, blocking external tracking images by default.

---

## Development

### Prerequisites
- [Node.js](https://nodejs.org/) 20+
- [Rust & Cargo](https://rustup.rs/) 1.80+
- Platform WebView dependencies for [Tauri v2](https://v2.tauri.app/start/prerequisites/)

### Run locally
```bash
npm install
npm run tauri dev
```

### Build production installer
```bash
npm run tauri build
```

---

## Architecture

```text
mailpines/desktop
├── src/                     # React + TypeScript + Framer Motion UI
│   ├── App.tsx              # 4-zone desktop workspace & keyboard triage
│   ├── api.ts               # Typed Tauri IPC wrappers
│   ├── components/          # Titlebar, LoginView, Composer, CommandPalette, WorkspaceDrawer, EmailBody
│   └── styles/desktop.css   # MailPines Jet Ink / Sun Yellow / Warm Paper theme
└── src-tauri/               # Rust native core
    └── src/
        ├── lib.rs           # Tauri commands, system tray & window lifecycle
        ├── client.rs        # HTTP/2 Portal + JMAP API & background SSE push
        ├── cache.rs         # Local SQLite + FTS5 cache & <5ms search
        └── vault.rs         # Native OS Keychain integration
```

---

## License

MIT — see [LICENSE](./LICENSE).
