# Quire

[简体中文](./README.md) | English

A small, local-first desktop app for writing long-form novels, built with Tauri v2 and React (~3 MB installer).

The idea is simple: keep an entire novel in plain Markdown and YAML files tracked by Git, write in a distraction-free desktop editor, and optionally run an external AI tool (Antigravity, DSH, Cursor, Claude Code, etc.) side-by-side on the same folder—without built-in API keys and without letting the AI edit canonical chapters directly.

## What It Does

- **Plain text on disk**: Chapters, blueprints, character cards, worldbuilding notes, foreshadowing, and snapshots are regular files. You can open the same folder in Obsidian or VS Code anytime.
- **Safe saving**: Checks SHA-256 hashes before writing, writes to a temp file, and renames atomically. Auto-save and external file reloads wait for IME composition to finish.
- **Bilingual writing & export**: Switch between Chinese and English typography, check both word count and web-novel character count, and copy clean plain text with full-width paragraph indentation in one click.
- **Proposal inbox & two-layer diff**: External agents write drafts, revisions, critiques, blueprints, and state patches into `proposals/`. Revisions let you accept or keep each paragraph block while seeing character-level edits inline. Phrases from your blacklist are highlighted, and selecting any cliché lets you blacklist it immediately.
- **Story Bible & character timeline**: Keep chapter blueprints, upcoming foreshadowing, and clickable review quotes (jump straight to the quoted sentence) in the right drawer. Edit character cards, worldbuilding docs, arc summaries, and style rules in-app, and inspect each character's state and inventory across chapters (flags contradictions if reordering chapters causes an item to be removed before it was acquired).
- **Chapter reordering & Git tools**: Drag chapters to reorder in the sidebar without renaming files on disk (`c001.md` stays `c001.md`); archiving a chapter hides it without deleting files. The bottom bar shows Git status, creates local checkpoints, and runs safe `git pull --ff-only && git push` syncs.

## Download

Get the latest build from [Releases](https://github.com/upuphero/quire/releases/latest):

- **Windows installer**: `Quire_*_x64-setup.exe` (or `.msi`). Install over your existing copy to upgrade; your novels and settings stay intact.
- **Windows portable**: `Quire_*_x64-portable.zip`. Unzip and run `Quire.exe` directly.
- **macOS (Apple Silicon)**: `Quire_*_aarch64.dmg`. Drag `Quire.app` to `/Applications`. Since builds are ad-hoc signed, run this once before opening:
  ```bash
  xattr -cr /Applications/Quire.app
  ```

From `v0.1.1` onward, Quire checks GitHub Releases on startup and shows a small notice in the bottom bar when a newer release is available (or check manually in Settings).

## Basic Workflow

1. Open Quire and pick an existing novel folder (containing `novel.config.yaml`), or pick an empty folder to generate the starter layout.
2. Write in the Studio view; changes save automatically.
3. When you want AI help, open the right drawer -> **Agent Bridge**, copy a prompt, and paste it into your external agent working in the same folder. When the agent writes to `proposals/`, review and merge it from the **Inbox**.

## Novel Folder Layout

Keep your novel folder in a separate private Git repository from the Quire app:

```text
my-novel/
├── novel.config.yaml       # Title, chapter order, archived chapters, export preset
├── chapters/               # Canonical chapters (.md, keep read-only for AI via hooks)
├── blueprints/             # Per-chapter plans (.yaml)
├── characters/             # Character cards (.md)
├── worldbuilding/          # Setting & lore notes (.md)
├── style/
│   ├── guide.md            # Style notes & samples
│   └── banned-phrases.yaml # Cliché blacklist
├── state/
│   ├── foreshadowing.yaml  # Foreshadowing list
│   ├── arc_summaries.md    # Volume/arc summaries
│   └── snapshots/          # Per-chapter state snapshots (c001.yaml)
└── proposals/              # AI output staging area
    └── archive/            # Accepted or rejected proposals
```

## Development

Requires Node.js 22+, pnpm 9+, Rust 1.91+, and standard Tauri platform tools (MSVC C++ Build Tools on Windows; Xcode Command Line Tools on macOS).

```bash
pnpm install
pnpm typecheck
pnpm test
cargo test --manifest-path src-tauri/Cargo.toml

# Run in dev mode
pnpm tauri dev

# Build release bundle
pnpm tauri build
```
