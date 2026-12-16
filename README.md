# Ajna-Flow

Ajna-Flow is a local-first Linux desktop note-taking and spatial thinking application built with **Tauri v2 (Rust + React/TypeScript/Vite)**. It combines infinite **Canvases**, GoodNotes-style paginated **Notebooks**, non-destructive PDF annotation, and stylus-first **Ink Tools** backed by a plain filesystem **Vault** of self-contained **Document Bundles**.

## Prerequisites (Linux / Arch / Omarchy)

Ensure the following system packages and toolchains are installed:

- **Node.js** (v20+) and **npm**
- **Rust** toolchain (`rustc`, `cargo`, `rustfmt`, `clippy`)
- **Tauri v2 Linux dependencies**:
  - `webkit2gtk-4.1`
  - `gtk3`
  - `librsvg`
  - `libayatana-appindicator`
  - `base-devel` / `pkgconf`
- **Drawing tablet detection (optional)**: `libwacom`

## Development

Install frontend dependencies:

```bash
npm install
```

Run the desktop app in development mode:

```bash
npm run tauri dev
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
```

## Project Structure

- `src/domain/` — Pure TypeScript domain logic (ink engine, canvas, notebook, history, shortcuts)
- `src/adapters/` — Tauri IPC client seams and in-memory test doubles
- `src/renderer/` — Multi-layer HTML5 Canvas 2D ink renderer and document views
- `src/audio/` — Cross-tab audio playback store and mini-player
- `src/ui/` — Application shell, sidebar, tabs, toolbar, and settings UI
- `src-tauri/` — Rust backend (`vault`, `tablet`, `settings`, and thin Tauri IPC commands)
