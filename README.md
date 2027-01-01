<p align="center">
  <img alt="Mermaid Visual Editor" src="./icons/mermaid.svg" width="80" />
</p>

# Mermaid Visual Editor for OpenIDEA

A visual diagram editor plugin (`dengliu.mermaid`) for [OpenIDEA](https://github.com/l0ng-ai/openidea), powered by **Mermaid 12.4.1**. Edit fenced ```` ```mermaid ```` blocks directly from Markdown Live Preview, Split, or Source mode, as well as standalone `.mmd` / `.mermaid` files — emitting strictly standard Mermaid syntax with live auto-save and shared IDE undo/redo.

<p align="center">
  <img alt="Animated demo of Mermaid Visual Editor in OpenIDEA" src="./screenshots/visual-editor-demo.webp" width="900" />
</p>

## Features

- **Markdown Live Preview (`markdown.codeBlock` menu, API 1.28):** Adds an **Edit Mermaid Diagram** button directly on every fenced ```` ```mermaid ```` block (and opens on double-click via `primary = true`), while keeping Preview Only read-only. Edits auto-save back to the exact Markdown fence — preserving list indentation and blockquote prefixes — as normal undoable edits (`⌘Z` / `Ctrl+Z`).
- **Source & Split mode integration:** Displays an **Edit diagram visually** CodeLens above every ```` ```mermaid ```` block, plus editor context menu, editor title toolbar, and **Insert Mermaid Diagram** command.
- **Standalone `.mmd` / `.mermaid` custom editor:** Open Mermaid files directly with custom Mermaid file icons and live bidirectional source ↔ visual split editing.
- **Strictly standard Mermaid 12.4.1 syntax:**
  - Full visual graph editing on `flowchart` / `graph` (add/edit/delete nodes, edges, subgraphs, drag-to-connect, endpoint rewiring, WYSIWYG rich labels, `Auto (ELK)` / `Dagre` / `Grid` layouts, diagram & per-edge curve styles, and `layout: grid` drag-to-cell placement).
  - Structured visual editing on `sequenceDiagram`, `stateDiagram`, `classDiagram`, and `erDiagram`.
  - Live `Code` drawer + preview fallback for `pie`, `gantt`, `timeline`, `journey`, and advanced syntax.
  - Automatic OpenIDEA theme sync (Islands Light, Islands Dark, and custom themes).

## Screenshots

| Markdown Live Preview | Visual Editor Dialog | Standalone `.mmd` Split Editor |
| :---: | :---: | :---: |
| ![Markdown Live Preview](./screenshots/live-preview-mermaid.png) | ![Visual Editor Dialog](./screenshots/visual-editor-dialog.png) | ![Standalone .mmd Split Editor](./screenshots/mmd-split-editor.png) |

## Commands & Menus

- `Edit Mermaid Diagram` (`dengliu.mermaid.edit-diagram`) — contributed to `markdown.codeBlock` (`primary = true`), `editor.context`, `editor.title`, and Markdown CodeLens.
- `Insert Mermaid Diagram` (`dengliu.mermaid.insert-diagram`) — inserts a starter ```` ```mermaid ```` block at the caret and opens the visual editor.
- **Custom Editor & File Icons** — default visual editor and file icons for `*.mmd` and `*.mermaid`, plus a **Mermaid Diagram** file template.

## Capabilities

| Capability | Why it is needed |
| --- | --- |
| `editor.read` | Reads the active Markdown document to locate fenced ```` ```mermaid ```` blocks and receive block text from `markdown.codeBlock`. |
| `editor.write` | Applies visual diagram edits back to the exact Markdown fence as a normal undoable edit. |

## Building & Testing

```sh
# Build Rust Wasm component + React/Vite webview bundle
make build

# Run Rust + Vitest unit tests
make test

# Run Playwright Chromium end-to-end tests
make e2e

# Validate package manifest, screenshots, assets, and Wasm component
openidea-plugin check .
```

## Local Development in OpenIDEA

```sh
make build
openidea-plugin link .
```

Requires OpenIDEA plugin API `^1.28` (`menu = "markdown.codeBlock"` and `dismissOnOutsideClick`).

## License

[Apache-2.0](LICENSE)
