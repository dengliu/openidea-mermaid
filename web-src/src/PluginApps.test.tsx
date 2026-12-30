import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DialogApp } from "./DialogApp";
import { CustomEditorApp } from "./CustomEditorApp";
import type { OpenideaBridge, OpenideaDocumentState } from "./openidea";

vi.mock("./mermaidRenderer", () => ({
  renderMermaidSvg: vi.fn(async (src: string) => ({
    svg: `<svg viewBox="0 0 320 160" width="320" height="160"><g class="node default" data-id="A"><rect x="10" y="10" width="80" height="40"/><text>${src.trim()}</text></g></svg>`,
  })),
}));

afterEach(() => {
  cleanup();
  delete window.openidea;
  vi.clearAllMocks();
});

function createMockDialogBridge() {
  const sent: string[] = [];
  let listener: ((raw: string) => void) | null = null;
  const close = vi.fn();
  const bridge: OpenideaBridge = {
    postMessage: (raw) => sent.push(raw),
    onMessage: (fn) => {
      listener = fn;
    },
    theme: { dark: false, vars: { "--bg-editor": "#ffffff", "--accent": "#3574f0" } },
    onThemeChange: () => {},
    dialog: { close },
  };
  return {
    bridge,
    sent,
    close,
    deliver: (payload: unknown) => listener?.(JSON.stringify(payload)),
  };
}

describe("DialogApp & CustomEditorApp plugin webviews", () => {
  it("auto-saves edits on each change, coalesces in-flight applies, and closes cleanly on Esc", async () => {
    const mock = createMockDialogBridge();
    window.openidea = mock.bridge;

    render(<DialogApp />);
    expect(mock.sent.map((s) => JSON.parse(s))).toEqual([{ type: "ready" }]);

    act(() => {
      mock.deliver({
        type: "init",
        source: "flowchart LR\n  A[Client] --> B[API]",
        path: "/work/docs/arch.md",
        startLine: 6,
        endLine: 9,
        readOnly: false,
        viewMode: "live",
      });
    });

    await screen.findByText(/docs\/arch\.md : L7–10/);
    expect(screen.queryByRole("button", { name: "Apply" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Apply & Close" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();

    // Open the live source drawer and make two rapid edits while the first apply is in flight.
    fireEvent.click(screen.getByRole("button", { name: /Code/i }));
    const textarea = await screen.findByRole("textbox", { name: "Mermaid source" });
    fireEvent.change(textarea, { target: { value: "flowchart TD\n  A[Client] --> C[Cache]" } });
    fireEvent.change(textarea, { target: { value: "flowchart TD\n  A[Client] --> D[Queue]" } });

    // Only the first apply was sent immediately; the second waits until the first settles.
    expect(mock.sent.map((s) => JSON.parse(s))).toEqual([
      { type: "ready" },
      { type: "apply", source: "flowchart TD\n  A[Client] --> C[Cache]" },
    ]);

    // Pressing Esc while a save is still pending waits for the final save to complete before closing.
    fireEvent.keyDown(window, { key: "Escape" });
    expect(mock.close).not.toHaveBeenCalled();

    act(() => {
      mock.deliver({ type: "applied", ok: true, version: 2, startLine: 6, endLine: 9 });
    });
    expect(mock.sent.map((s) => JSON.parse(s))[2]).toEqual({
      type: "apply",
      source: "flowchart TD\n  A[Client] --> D[Queue]",
    });
    expect(mock.close).not.toHaveBeenCalled();

    act(() => {
      mock.deliver({ type: "applied", ok: true, version: 3, startLine: 6, endLine: 9 });
    });
    expect(mock.close).toHaveBeenCalledTimes(1);
    expect(mock.sent.map((s) => JSON.parse(s)).at(-1)).toEqual({ type: "close" });
  });

  it("syncs standalone .mmd files bidirectionally via window.openidea.document", async () => {
    let changeHandler: ((state: OpenideaDocumentState) => void) | null = null;
    const replace = vi.fn(async (version: number, text: string) => ({ version: version + 1, text }));
    window.openidea = {
      postMessage: () => {},
      onMessage: () => {},
      theme: { dark: true, vars: { "--bg-editor": "#1e1f22" } },
      onThemeChange: () => {},
      document: {
        get: async () => ({
          version: 1,
          text: "flowchart LR\n  A[Start] --> B[End]",
          readOnly: false,
          name: "flow.mmd",
        }),
        onChange: (fn) => {
          changeHandler = fn;
        },
        edit: async (version) => ({ version: version + 1 }),
        replace,
      },
    };

    render(<CustomEditorApp />);
    const codeToggle = await screen.findByRole("button", { name: /Code/i });
    fireEvent.click(codeToggle);
    const textarea = (await screen.findByRole("textbox", { name: "Mermaid source" })) as HTMLTextAreaElement;
    expect(textarea.value).toContain("A[Start] --> B[End]");

    fireEvent.change(textarea, { target: { value: "flowchart TD\n  A[Start] --> C[Next]" } });
    await waitFor(() => expect(replace).toHaveBeenCalledWith(1, "flowchart TD\n  A[Start] --> C[Next]"));

    act(() => {
      changeHandler?.({ version: 3, text: "flowchart LR\n  X[External] --> Y[Update]" });
    });
    await waitFor(() => expect(textarea.value).toContain("X[External] --> Y[Update]"));
  });
});
