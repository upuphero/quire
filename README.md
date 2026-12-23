<div align="center">

# Quire

**A local-first, plain-text desktop workbench for long-form novelists.**

English | [简体中文](./README.zh-CN.md)

[![Release](https://img.shields.io/github/v/release/upuphero/quire?style=flat-square)](https://github.com/upuphero/quire/releases/latest)
[![CI](https://img.shields.io/github/actions/workflow/status/upuphero/quire/ci.yml?style=flat-square&label=CI)](https://github.com/upuphero/quire/actions/workflows/ci.yml)

</div>

---

**Quire** is a lightweight native desktop app built with **Tauri v2 + React** (~3 MB installer) for writing long-form fiction (100k–2M+ words) without vendor lock-in, proprietary databases, or built-in API keys.

Your entire book lives in a normal folder of **Markdown + YAML + Git** files. You can write solo with zero distractions, or work side-by-side with any external AI coding/writing agent (such as Antigravity, DeepSeek Harness, Cursor, or Claude Code) while keeping your canonical manuscript physically protected.

---

## Why Quire?

- **Plain-Text First, Zero Lock-In** — Every chapter, blueprint, character card, and foreshadowing tracker is standard Markdown/YAML. Open the same folder anytime in Obsidian, VS Code, or any text editor.
- **No Built-in API Keys** — Quire never stores API keys or proxies requests. Reuse your existing external AI tools side-by-side on the same folder.
- **Crash-Safe Writing & Chinese/English Typography** — Restricted novel AST editor with IME composition protection, zero-escape Markdown serialization (no mangled `——`, `……`, `“”`, or dialogue lines starting with `1. ` / `- `), SHA-256 optimistic locking, and atomic temp-file writes.
- **Safe AI Proposal Inbox & Two-Layer Diff** — External agents write drafts, revisions, reviews, blueprints, and state patches into `proposals/`. Review revisions with paragraph-level checkboxes + character-level inline diffs, stale-base warnings, AI-cliché phrase highlighting (highlight any phrase to blacklist it), and one-click quote jumping from review notes.
- **Story Bible & Character Evolution Timeline** — Track foreshadowing with dynamic chapter-order distance alerts, edit character cards / worldbuilding / arc summaries / style guides in-app, and inspect each character's chapter-by-chapter state & inventory timeline (with automatic reorder conflict detection).
- **One-Click Web-Novel Export & Built-in Git Safety** — Bilingual dual-metric word counter (core words & platform character count), one-click formatted export with full-width paragraph indentation, local Git checkpoints, and safe non-blocking `--ff-only` sync.

---

## Download & Install

Grab the latest installers from [**GitHub Releases**](https://github.com/upuphero/quire/releases/latest):

| Platform | File | Notes |
| :--- | :--- | :--- |
| **Windows (Installer)** | `Quire_*_x64-setup.exe` *(recommended)* or `.msi` | Standard per-user install; upgrades cleanly in place. |
| **Windows (Portable)** | `Quire_*_x64-portable.zip` | Unzip and double-click `Quire.exe` — no installation needed. |
| **macOS (Apple Silicon)** | `Quire_*_aarch64.dmg` | Drag `Quire.app` into `/Applications`. On first launch, run once in Terminal:<br>`xattr -cr /Applications/Quire.app` |

> **Updates**: Starting with `v0.1.1`, Quire silently checks GitHub Releases on startup and shows a subtle **New version available** badge in the status bar (or check manually under **Settings**). Download and install over your existing copy — your novel folders and recent vaults are untouched.

---

## Quick Start (3 Steps)

1. **Launch Quire** and choose either:
   - **Open an existing novel folder** (any directory containing `novel.config.yaml`), or
   - **Initialize a new novel folder** to scaffold the full folder layout in one click.
2. **Write in Studio**:
   - Drag chapters in the left sidebar to reorder (file IDs like `c001.md` never rename; display chapter numbers update automatically).
   - Switch between **ZH / EN** typography, track dual word counts, and click **Copy Publish Text** to copy clean text ready for web-novel platforms.
   - Use the bottom bar to create local **Git Checkpoints** or run a **Safe Sync** (`git pull --ff-only && git push`).
3. **Collaborate with an External AI Agent (Optional)**:
   - Open the right drawer → **Agent Bridge**, copy a one-click task prompt (*Plan Blueprint*, *Draft Chapter*, *Critique*, *Polish*, or *Sync State*), and paste it into your external agent opened on the same novel folder.
   - Your agent outputs to `proposals/`; Quire immediately notifies your **Inbox** with a badge so you can inspect diffs and merge only the paragraphs you want.

---

## Novel Vault Structure

Your novel repository stays completely separate from Quire's app code (keep your novel in a private Git repo):

```text
my-novel/
├── novel.config.yaml      # Metadata, dynamic chapter order, archived chapters, export preset
├── chapters/              # Canonical manuscript (.md, read-only for AI)
├── blueprints/            # Per-chapter goals, beats, and hooks (.yaml)
├── characters/            # Character cards (.md + YAML frontmatter)
├── worldbuilding/         # Worldbuilding & lore notes (.md)
├── style/
│   ├── guide.md           # Narrative voice & writing samples
│   └── banned-phrases.yaml # AI-cliché blacklist highlighted during review
├── state/
│   ├── foreshadowing.yaml # Foreshadowing tracker
│   ├── arc_summaries.md   # Rolling volume/arc summaries
│   └── snapshots/         # Per-chapter state deltas (c001.yaml, zero Git conflict)
└── proposals/             # AI staging area (drafts, revisions, reviews, state patches)
    └── archive/           # Accepted or rejected proposals
```

---

## Local Development

**Prerequisites**: Node.js 22+, pnpm 9+, Rust stable (`1.91+`), and platform Tauri prerequisites (MSVC C++ Build Tools on Windows; Xcode Command Line Tools on macOS).

```bash
# Install dependencies
pnpm install

# Run frontend typecheck and unit tests
pnpm typecheck
pnpm test

# Run Rust core unit tests
cargo test --manifest-path src-tauri/Cargo.toml

# Start desktop app in development mode
pnpm tauri dev

# Build production installer
pnpm tauri build
```
