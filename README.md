# Mermaid Visual Editor for OpenIDEA

Visual diagram editor plugin (`dengliu.mermaid`) for [OpenIDEA](https://github.com/l0ng-ai/openidea), powered by **Mermaid 12.4.1**.

## Features

- **Markdown Live Preview & Preview Only (`markdown.codeBlock` menu, API 1.28):** Adds an **Edit Mermaid Diagram** button directly on every fenced ```` ```mermaid ```` block. Edits apply back to the exact Markdown fence as a normal undoable edit (`⌘Z` / `Ctrl+Z` works seamlessly).
- **Source & Split mode integration:** Displays an **Edit diagram visually** CodeLens above every ```` ```mermaid ```` block, plus editor context menu, editor title toolbar, and **Insert Mermaid Diagram** command.
- **Standalone `.mmd` / `.mermaid` custom editor:** Open Mermaid files directly in a split/preview visual editor with live bidirectional synchronization and shared undo/redo.
- **Strictly standard Mermaid 12.4.1 syntax:**
  - Full visual graph editing on `flowchart` / `graph` (add/edit/delete nodes, edges, subgraphs, drag-to-connect, endpoint rewiring, WYSIWYG rich labels, native `Auto (ELK)` / `Dagre` / `Grid` layouts, diagram & per-edge curve styles, and `layout: grid` row/column placement with drag-to-cell).
  - Structured visual editing on `sequenceDiagram`, `stateDiagram`, `classDiagram`, and `erDiagram`.
  - Graceful source drawer + live preview fallback for `pie`, `gantt`, `timeline`, `journey`, and advanced syntax.
  - Automatic OpenIDEA theme sync (Islands Light, Islands Dark, and custom themes).

## Building & Testing

```sh
# Build Rust Wasm component + React/Vite webview bundle
make build

# Run Rust + Vitest unit tests
make test

# Run Playwright Chromium end-to-end tests
make e2e

# Validate package manifest, assets, and Wasm component with OpenIDEA CLI
openidea-plugin check .
```

## Local Development in OpenIDEA

```sh
make build
openidea-plugin link .
```

Requires OpenIDEA plugin API `^1.28` (`menu = "markdown.codeBlock"`).
