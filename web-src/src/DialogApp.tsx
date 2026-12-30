import { useCallback, useEffect, useRef, useState } from "react";
import { MermaidVisualEditor } from "./MermaidVisualEditor";
import { renderMermaidSvg } from "./mermaidRenderer";
import { useOpenideaTheme } from "./themeSync";
import styles from "./DialogApp.module.css";

interface InitPayload {
  type: "init";
  source: string;
  path: string;
  startLine: number;
  endLine: number;
  readOnly: boolean;
  viewMode: string;
}

interface AppliedPayload {
  type: "applied";
  ok: boolean;
  version?: number;
  startLine?: number;
  endLine?: number;
  error?: string;
}

type HostMessage = InitPayload | AppliedPayload;

const FALLBACK_STARTER = "flowchart LR\n  Client[Client] --> Service[Service]\n  Service --> Store[(Database)]";

function shortPath(path: string): string {
  if (!path) return "Markdown block";
  const parts = path.split("/");
  return parts.length <= 3 ? path : parts.slice(-3).join("/");
}

export function DialogApp() {
  const themeKey = useOpenideaTheme();
  const [initialized, setInitialized] = useState(false);
  const [path, setPath] = useState("");
  const [lineRange, setLineRange] = useState<{ start: number; end: number }>({ start: 0, end: 0 });
  const [readOnly, setReadOnly] = useState(false);
  const [savedSource, setSavedSource] = useState("");
  const [source, setSource] = useState("");
  const [history, setHistory] = useState<{ undo: string[]; redo: string[] }>({ undo: [], redo: [] });
  const [svgState, setSvgState] = useState<{ svg?: string; error?: string }>({});
  const [status, setStatus] = useState<{ kind: "idle" | "saving" | "saved" | "error"; text?: string }>({
    kind: "idle",
  });
  const closeAfterApplyRef = useRef(false);

  const dirty = initialized && source !== savedSource;

  useEffect(() => {
    const bridge = window.openidea;
    if (!bridge) {
      // Standalone browser preview fallback when opened outside OpenIDEA.
      setInitialized(true);
      setPath("preview.md");
      setLineRange({ start: 0, end: 4 });
      setSavedSource(FALLBACK_STARTER);
      setSource(FALLBACK_STARTER);
      return;
    }

    bridge.onMessage((raw) => {
      let msg: HostMessage;
      try {
        msg = JSON.parse(raw) as HostMessage;
      } catch {
        return;
      }
      if (msg.type === "init") {
        setInitialized(true);
        setPath(msg.path ?? "");
        setLineRange({ start: msg.startLine ?? 0, end: msg.endLine ?? 0 });
        setReadOnly(Boolean(msg.readOnly));
        setSavedSource(msg.source ?? "");
        setSource(msg.source ?? "");
        setHistory({ undo: [], redo: [] });
        setStatus({ kind: "idle" });
      } else if (msg.type === "applied") {
        if (msg.ok) {
          setSavedSource((prev) => {
            void prev;
            return latestSourceRef.current;
          });
          if (typeof msg.startLine === "number" && typeof msg.endLine === "number") {
            setLineRange({ start: msg.startLine, end: msg.endLine });
          }
          setStatus({ kind: "saved", text: "Applied to Markdown" });
          if (closeAfterApplyRef.current) {
            closeAfterApplyRef.current = false;
            bridge.postMessage(JSON.stringify({ type: "close" }));
            bridge.dialog?.close();
          }
        } else {
          closeAfterApplyRef.current = false;
          setStatus({ kind: "error", text: msg.error ?? "Failed to apply edits" });
        }
      }
    });

    bridge.postMessage(JSON.stringify({ type: "ready" }));
  }, []);

  const latestSourceRef = useRef(source);
  latestSourceRef.current = source;

  useEffect(() => {
    if (!initialized) return;
    if (!source.trim()) {
      setSvgState({});
      return;
    }
    let alive = true;
    const timer = setTimeout(() => {
      void renderMermaidSvg(source, themeKey, () => alive).then((result) => {
        if (!alive || !result) return;
        if ("svg" in result) {
          setSvgState({ svg: result.svg });
        } else {
          setSvgState((prev) => ({ svg: prev.svg, error: result.error }));
        }
      });
    }, 60);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [initialized, source, themeKey]);

  const handleChangeSource = useCallback((next: string) => {
    setSource((current) => {
      if (next === current) return current;
      setHistory((h) => ({ undo: [...h.undo.slice(-99), current], redo: [] }));
      return next;
    });
    setStatus({ kind: "idle" });
  }, []);

  const handleUndo = useCallback(() => {
    setHistory((h) => {
      if (h.undo.length === 0) return h;
      const previous = h.undo[h.undo.length - 1]!;
      const current = latestSourceRef.current;
      setSource(previous);
      setStatus({ kind: "idle" });
      return { undo: h.undo.slice(0, -1), redo: [...h.redo, current] };
    });
  }, []);

  const handleRedo = useCallback(() => {
    setHistory((h) => {
      if (h.redo.length === 0) return h;
      const next = h.redo[h.redo.length - 1]!;
      const current = latestSourceRef.current;
      setSource(next);
      setStatus({ kind: "idle" });
      return { undo: [...h.undo, current], redo: h.redo.slice(0, -1) };
    });
  }, []);

  const applyChanges = useCallback(
    (closeAfter: boolean) => {
      if (readOnly) return;
      const bridge = window.openidea;
      if (!bridge) {
        setSavedSource(latestSourceRef.current);
        setStatus({ kind: "saved", text: "Applied" });
        return;
      }
      closeAfterApplyRef.current = closeAfter;
      setStatus({ kind: "saving", text: "Applying…" });
      bridge.postMessage(JSON.stringify({ type: "apply", source: latestSourceRef.current }));
    },
    [readOnly],
  );

  const handleCancel = useCallback(() => {
    window.openidea?.postMessage(JSON.stringify({ type: "close" }));
    window.openidea?.dialog?.close();
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (dirty && !readOnly) applyChanges(false);
      } else if (mod && e.key === "Enter") {
        e.preventDefault();
        if (!readOnly) applyChanges(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [dirty, readOnly, applyChanges]);

  if (!initialized) {
    return (
      <div className={styles.shell}>
        <div className={styles.loading}>Loading Mermaid diagram…</div>
      </div>
    );
  }

  return (
    <div className={styles.shell} data-mermaid-plugin-dialog="">
      <div className={styles.editorArea}>
        <MermaidVisualEditor
          source={source}
          mermaidSvg={svgState.svg}
          mermaidError={svgState.error}
          editable={!readOnly}
          editingSource={false}
          embedded
          onToggleSource={() => {}}
          onChangeSource={handleChangeSource}
          onUndo={handleUndo}
          onRedo={handleRedo}
        />
      </div>
      <footer className={styles.footer}>
        <div className={styles.meta}>
          <span className={styles.pathLabel} title={path}>
            {shortPath(path)}
            {lineRange.end > 0 ? ` : L${lineRange.start + 1}–${lineRange.end + 1}` : ""}
          </span>
          {dirty && <span className={`${styles.badge} ${styles.badgeDirty}`}>Unsaved changes</span>}
          {!dirty && status.kind === "saved" && (
            <span className={`${styles.badge} ${styles.badgeSaved}`}>{status.text}</span>
          )}
          {status.kind === "error" && (
            <span className={`${styles.badge} ${styles.badgeError}`} role="alert">
              {status.text}
            </span>
          )}
        </div>
        <div className={styles.actions}>
          <button type="button" className={styles.btn} onClick={handleCancel}>
            Cancel
          </button>
          <button
            type="button"
            className={styles.btn}
            disabled={readOnly || !dirty || status.kind === "saving"}
            onClick={() => applyChanges(false)}
          >
            Apply
          </button>
          <button
            type="button"
            className={`${styles.btn} ${styles.btnPrimary}`}
            disabled={readOnly || status.kind === "saving"}
            onClick={() => applyChanges(true)}
          >
            Apply &amp; Close
          </button>
        </div>
      </footer>
    </div>
  );
}
