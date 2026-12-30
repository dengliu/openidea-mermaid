import mermaid from "mermaid";

export type MermaidRenderResult = { svg: string } | { error: string };

let renderSeq = 0;
let lastConfiguredKey = "";
let renderQueue: Promise<unknown> = Promise.resolve();
const renderCache = new Map<string, MermaidRenderResult>();
const CACHE_LIMIT = 64;

function cssToken(...names: string[]): string | undefined {
  const css = getComputedStyle(document.documentElement);
  for (const name of names) {
    const val = css.getPropertyValue(name).trim();
    if (/^(#[0-9a-f]{3,8}|rgba?\([^)]*\))$/i.test(val)) return val;
  }
  return undefined;
}

function buildThemeVariables(): Record<string, string | boolean> {
  const dark = document.documentElement.dataset.theme === "dark";
  const canvas = cssToken("--bg-editor", "--bg-app") ?? (dark ? "#1e1f22" : "#ffffff");
  const surface = dark
    ? (cssToken("--bg-floating-toolbar", "--bg-popup", "--bg-elev") ?? "#2b2d30")
    : (cssToken("--bg-elev", "--bg-popup") ?? "#f3f5f8");
  const cluster = dark
    ? (cssToken("--bg-selected", "--bg-elev") ?? "#2e436e")
    : (cssToken("--bg-hover", "--bg-elev") ?? "#ebedf0");
  const ink = cssToken("--fg-strong", "--fg") ?? (dark ? "#dfe1e5" : "#0d1117");
  const line = cssToken("--fg-secondary", "--fg") ?? (dark ? "#9da0a8" : "#59636e");
  const text = cssToken("--fg") ?? (dark ? "#bcbec4" : "#1f2328");
  const accent = cssToken("--accent") ?? "#3574f0";

  return {
    darkMode: dark,
    background: canvas,
    mainBkg: surface,
    secondBkg: surface,
    primaryColor: surface,
    secondaryColor: cluster,
    tertiaryColor: surface,
    primaryBorderColor: ink,
    secondaryBorderColor: line,
    tertiaryBorderColor: line,
    nodeBorder: ink,
    primaryTextColor: ink,
    secondaryTextColor: ink,
    tertiaryTextColor: ink,
    nodeTextColor: ink,
    textColor: text,
    titleColor: ink,
    classText: ink,
    lineColor: line,
    defaultLinkColor: line,
    edgeLabelBackground: canvas,
    clusterBkg: cluster,
    clusterBorder: line,
    actorBkg: surface,
    actorBorder: line,
    actorTextColor: ink,
    actorLineColor: line,
    cScale0: accent,
  };
}

function configureMermaid(themeKey: string) {
  if (lastConfiguredKey === themeKey) return;
  lastConfiguredKey = themeKey;
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    theme: "base",
    themeVariables: buildThemeVariables(),
    flowchart: { htmlLabels: true },
  });
}

function cleanupTempNodes(id: string) {
  for (const tempId of [`d${id}`, `i${id}`, id]) {
    document.getElementById(tempId)?.remove();
  }
}

export function renderMermaidSvg(
  source: string,
  themeKey: string,
  isAlive: () => boolean,
): Promise<MermaidRenderResult | null> {
  const cacheKey = `${themeKey}\n${source}`;
  const cached = renderCache.get(cacheKey);
  if (cached) return Promise.resolve(cached);

  const task = renderQueue.then(async (): Promise<MermaidRenderResult | null> => {
    if (!isAlive()) return null;
    const hit = renderCache.get(cacheKey);
    if (hit) return hit;

    configureMermaid(themeKey);
    const id = `openidea-mermaid-plugin-${++renderSeq}`;
    try {
      const { svg } = await mermaid.render(id, source);
      const res: MermaidRenderResult = { svg };
      if (renderCache.size >= CACHE_LIMIT) {
        const oldest = renderCache.keys().next().value;
        if (oldest) renderCache.delete(oldest);
      }
      renderCache.set(cacheKey, res);
      return res;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      return { error: msg.trim() || "Invalid Mermaid diagram" };
    } finally {
      cleanupTempNodes(id);
    }
  });

  renderQueue = task.catch(() => undefined);
  return task;
}
