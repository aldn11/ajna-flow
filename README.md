# Ajna-Flow

Ajna-Flow is a local-first Linux desktop note-taking and spatial thinking application built with **Tauri v2 (Rust + React/TypeScript/Vite)**. It combines infinite **Canvases**, GoodNotes-style paginated **Notebooks**, non-destructive PDF annotation, and stylus-first **Ink Tools** backed by a plain filesystem **Vault** of self-contained **Document Bundles**.

## Features (v1.0)

- **Local-First Vault**: Organize **Folders** and **Documents** directly on disk. Each **Document** is stored as an atomic **Document Bundle** (`*.ajna-canvas` or `*.ajna-notebook`) with private immutable **Assets** (`assets/`) hidden from the sidebar tree.
- **Infinite Canvas**: Smooth zoom/pan surface supporting Text, Image, Pinned PDF, and inline Audio **Cards**, directional **Connectors** with labels, clipboard/drag-and-drop ingestion, and automatic **Stroke** ↔ **Card** anchoring with proportional resize scaling.
- **Paginated Notebooks & Non-Destructive PDF Annotation**: Custom **Covers**, **Paper Templates** (Blank, Lined, Grid, Dotted; A4/Letter; Portrait/Landscape), thumbnail sidebar with drag-to-reorder, and a shared PDF.js engine storing annotations in sidecar `*.annotations.json` files without mutating source PDFs.
- **Stylus-First Ink Tools**: Low-latency multi-layer Canvas 2D renderer with One-Euro stroke smoothing, Pen, Pencil, Highlighter (with straight-line / angle-snap), Precision & Stroke Erasers, fading Laser pointer, Lasso transform, and deterministic Undo/Redo.
- **Cross-Tab Audio**: Inline Audio **Cards** play through a persistent global mini-player so you can keep listening while annotating a Pinned PDF or **Notebook** in another tab.
- **Drawing Tablet & Shortcuts**: Automatic startup `libwacom` detection (**Tablet Profile**), customizable keyboard shortcuts, and stylus side-button bindings in **Settings → Shortcuts & Tablet**.

## Prerequisites (Linux / Arch / Omarchy)

Ensure the following system packages and toolchains are installed:

- **Node.js** (v20+) and **npm**
- **Rust** toolchain (`rustc`, `cargo`, `rustfmt`, `clippy`)
- **Tauri v2 Linux dependencies**:
  - `webkit2gtk-4.1`
  - `gtk3`
  - `librsvg`
  - `libayatana-appindicator`
  - `alsa-lib` (native Rust audio playback via `rodio` / `cpal`)
  - `base-devel` / `pkgconf`
- **Drawing tablet detection (optional, recommended for Wacom)**: `libwacom`

On Arch Linux / Omarchy:

```bash
sudo pacman -S --needed webkit2gtk-4.1 gtk3 librsvg libayatana-appindicator alsa-lib base-devel pkgconf libwacom
```

## Development

Install frontend dependencies:

```bash
npm install
```

Run the desktop app in development mode:

```bash
npm run tauri dev
```

## Quick Install (Linux Desktop + App Launcher)

After cloning the repository, run a single command to build and install the binary (`~/.local/bin/ajna-flow`), app icons, and `.desktop` launcher entry:

```bash
./install.sh
```

_(If you already built the release binary, you can pass `./install.sh --skip-build` to only install/refresh the binary, icons, and `.desktop` entry.)_

## Production Build

Build the release binary and Linux bundles (`.deb`, `.rpm`, `.AppImage` depending on installed packagers):

```bash
npm run tauri build
```

The compiled release binary is written to `src-tauri/target/release/ajna-flow`.

## Linux Wayland & Wacom Tablet Setup (Hyprland)

- **Tablet detection**: Ajna-Flow queries `libwacom-list-local-devices` at startup (non-blocking). If a supported Wacom tablet is connected, its **Tablet Profile** appears under **Settings → Shortcuts & Tablet** so you can bind physical stylus side buttons to actions such as Undo (`Ctrl+Z`), Hold-to-Erase, or Hold-to-Pan.
- **Wayland input**: Stylus pressure, tilt, and side buttons are consumed via standard W3C Pointer Events in WebKitGTK. Ensure your compositor (e.g., Hyprland) exposes your tablet via `libinput` without remapping stylus buttons to conflicting global compositor shortcuts.
- **GPU / DMABUF fallback**: If you encounter blank frames or WebKitGTK rendering artifacts on certain Wayland GPU drivers (e.g., proprietary NVIDIA), launch with:
  ```bash
  WEBKIT_DISABLE_DMABUF_RENDERER=1 npm run tauri dev
  ```

## Verification & Quality Checks

```bash
# Frontend
npm run typecheck
npm run lint
npm test

# Backend (Rust / Tauri)
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml

# Release build
npm run tauri build
```

## Project Structure

- `src/domain/` — Pure TypeScript domain logic (ink engine, canvas, notebook, PDF overlay model, history, shortcuts)
- `src/adapters/` — Tauri IPC client seams and in-memory test doubles
- `src/renderer/` — Multi-layer HTML5 Canvas 2D ink renderer, infinite Canvas view, Notebook view, and PDF.js engine
- `src/audio/` — Cross-tab audio playback store and mini-player
- `src/ui/` — Application shell, error boundary, sidebar, tabs, toolbar, and settings UI
- `src-tauri/` — Rust backend (`vault`, `tablet`, `settings`, and thin Tauri IPC commands)
