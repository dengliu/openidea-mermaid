import { expect, test } from "@playwright/test";

test("renders Mermaid 12.4.1 visually in dialog.html, edits layout/curves/nodes, and applies clean standard Mermaid", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const sent: string[] = [];
    let onMsg: ((raw: string) => void) | null = null;
    let closed = false;

    (window as unknown as Record<string, unknown>).__testBridge = {
      sent,
      isClosed: () => closed,
      deliver: (msg: unknown) => onMsg?.(JSON.stringify(msg)),
    };

    (window as unknown as { openidea: unknown }).openidea = {
      theme: {
        dark: false,
        vars: {
          "--bg-app": "#f7f8fa",
          "--bg-editor": "#ffffff",
          "--bg-elev": "#f3f5f8",
          "--fg": "#1f2328",
          "--fg-strong": "#0d1117",
          "--fg-secondary": "#59636e",
          "--accent": "#3574f0",
          "--border": "#d8dee4",
        },
      },
      onThemeChange: () => {},
      onMessage: (fn: (raw: string) => void) => {
        onMsg = fn;
      },
      postMessage: (raw: string) => {
        sent.push(raw);
        const parsed = JSON.parse(raw) as { type: string; source?: string };
        if (parsed.type === "ready") {
          setTimeout(() => {
            onMsg?.(
              JSON.stringify({
                type: "init",
                source: "flowchart LR\n  Client[Client] --> Api[API Gateway]\n  Api --> Db[(Database)]",
                path: "/work/docs/architecture.md",
                startLine: 4,
                endLine: 8,
                readOnly: false,
                viewMode: "live",
              }),
            );
          }, 10);
        } else if (parsed.type === "apply") {
          setTimeout(() => {
            onMsg?.(
              JSON.stringify({
                type: "applied",
                ok: true,
                version: 2,
                startLine: 4,
                endLine: 10,
              }),
            );
          }, 10);
        }
      },
      dialog: {
        close: () => {
          closed = true;
        },
      },
    };
  });

  await page.goto("/dialog.html");

  // Real Mermaid 12.4.1 SVG renders inside the embedded visual canvas.
  const svg = page.locator("[data-mermaid-expanded-dialog] svg").first();
  await expect(svg).toBeVisible();
  await expect(page.locator("[data-mermaid-expanded-dialog]")).toContainText("API Gateway");

  // Verify no modal Apply/Cancel footer buttons are shown.
  await expect(page.getByRole("button", { name: "Apply & Close" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Apply" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Cancel" })).toHaveCount(0);

  // Add a new shape via the left shape palette rail (this selects the new node and auto-saves).
  await page.getByRole("button", { name: "Insert shape" }).click();
  await page.getByRole("button", { name: "Rectangle" }).first().click();

  // Switch layout to native Grid and curve style to Rounded (pure Mermaid 12.4.1 config).
  await page.getByRole("combobox", { name: "Diagram layout" }).selectOption("grid");
  await page.getByRole("combobox", { name: "Line curve" }).selectOption("rounded");

  // Verify auto-save already sent clean standard Mermaid 12.4.1 with zero custom layout comments.
  await expect
    .poll(async () =>
      page.evaluate(() => {
        const sent = (window as unknown as { __testBridge: { sent: string[] } }).__testBridge.sent.map((s) =>
          JSON.parse(s),
        );
        const applies = sent.filter((m: { type: string }) => m.type === "apply");
        return applies.at(-1)?.source ?? "";
      }),
    )
    .toContain("curve: rounded");

  const latestSource = await page.evaluate(() => {
    const sent = (window as unknown as { __testBridge: { sent: string[] } }).__testBridge.sent.map((s) =>
      JSON.parse(s),
    );
    return sent.filter((m: { type: string }) => m.type === "apply").at(-1)?.source ?? "";
  });
  expect(latestSource).toContain("layout: grid");
  expect(latestSource).not.toContain("openidea-layout");

  // Layered Escape: focus the canvas while the newly inserted node is selected.
  // 1st Esc clears selection without closing the dialog; 2nd Esc closes it.
  await page.locator("[data-mermaid-expanded-dialog]").focus();
  await expect(page.getByRole("region", { name: "Node properties" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("region", { name: "Node properties" })).toHaveCount(0);
  expect(
    await page.evaluate(() => (window as unknown as { __testBridge: { isClosed: () => boolean } }).__testBridge.isClosed()),
  ).toBe(false);

  await page.keyboard.press("Escape");
  await expect
    .poll(async () =>
      page.evaluate(() => (window as unknown as { __testBridge: { isClosed: () => boolean } }).__testBridge.isClosed()),
    )
    .toBe(true);
});

test("edits standalone .mmd files bidirectionally in custom-editor.html", async ({ page }) => {
  await page.addInitScript(() => {
    const writes: { version: number; text: string }[] = [];
    (window as unknown as Record<string, unknown>).__docWrites = writes;

    (window as unknown as { openidea: unknown }).openidea = {
      theme: { dark: true, vars: { "--bg-editor": "#1e1f22", "--fg": "#bcbec4", "--accent": "#3574f0" } },
      onThemeChange: () => {},
      onMessage: () => {},
      postMessage: () => {},
      document: {
        get: async () => ({
          version: 1,
          text: "flowchart TD\n  Start[Start] --> Worker[Worker]",
          readOnly: false,
          name: "pipeline.mmd",
        }),
        onChange: () => {},
        edit: async (version: number) => ({ version: version + 1 }),
        replace: async (version: number, text: string) => {
          writes.push({ version, text });
          return { version: version + 1 };
        },
      },
    };
  });

  await page.goto("/custom-editor.html");

  await expect(page.locator("[data-mermaid-custom-editor]")).toContainText("Worker");
  await page.getByRole("button", { name: "Insert shape" }).click();
  await page.getByRole("button", { name: "Diamond" }).first().click();

  await expect
    .poll(async () => page.evaluate(() => (window as unknown as { __docWrites: unknown[] }).__docWrites.length))
    .toBeGreaterThan(0);

  const writes = await page.evaluate(
    () => (window as unknown as { __docWrites: { version: number; text: string }[] }).__docWrites,
  );
  expect(writes[0]!.text).toContain("Worker");
  expect(writes[0]!.text).toContain("{");
});
