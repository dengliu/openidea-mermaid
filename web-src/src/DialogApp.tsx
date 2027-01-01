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
  const [source, setSource] = useState("");
  const [history, setHistory] = useState<{ undo: string[]; redo: string[] }>({ undo: [], redo: [] });
  const [svgState, setSvgState] = useState<{ svg?: string; error?: string }>({});
  const [status, setStatus] = useState<{ kind: "idle" | "saving" | "saved" | "error"; text?: string }>({
    kind: "idle",
  });

  const latestSourceRef = useRef("");
  const lastSyncedSourceRef = useRef("");
  const inFlightSourceRef = useRef<string | null>(null);
  const readOnlyRef = useRef(false);
  const closeAfterFlushRef = useRef(false);

  latestSourceRef.current = source;
  readOnlyRef.current = readOnly;

  const closeDialogNow = useCallback(() => {
    const bridge = window.openidea;
    if (!bridge) return;
    closeAfterFlushRef.current = false;
    bridge.postMessage(JSON.stringify({ type: "close" }));
    bridge.dialog?.close();
  }, []);

  const flushNext = useCallback(() => {
    if (readOnlyRef.current) {
      if (closeAfterFlushRef.current) closeDialogNow();
      return;
    }
    const bridge = window.openidea;
    if (!bridge) {
      lastSyncedSourceRef.current = latestSourceRef.current;
      setStatus({ kind: "saved", text: "Saved" });
      return;
    }
    if (inFlightSourceRef.current !== null) return;
    if (latestSourceRef.current === lastSyncedSourceRef.current) {
      if (closeAfterFlushRef.current) closeDialogNow();
      return;
    }
    const nextSource = latestSourceRef.current;
    inFlightSourceRef.current = nextSource;
    setStatus({ kind: "saving", text: "Saving…" });
    bridge.postMessage(JSON.stringify({ type: "apply", source: nextSource }));
  }, [closeDialogNow]);

  const requestClose = useCallback(() => {
    const bridge = window.openidea;
    if (!bridge) return;
    if (
      readOnlyRef.current ||
      (inFlightSourceRef.current === null && latestSourceRef.current === lastSyncedSourceRef.current)
    ) {
      closeDialogNow();
      return;
    }
    closeAfterFlushRef.current = true;
    flushNext();
  }, [closeDialogNow, flushNext]);

  useEffect(() => {
    const bridge = window.openidea;
    if (!bridge) {
      // Standalone browser preview fallback when opened outside OpenIDEA.
      setInitialized(true);
      setPath("preview.md");
      setLineRange({ start: 0, end: 4 });
      latestSourceRef.current = FALLBACK_STARTER;
      lastSyncedSourceRef.current = FALLBACK_STARTER;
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
        const initSource = msg.source ?? "";
        const initReadOnly = Boolean(msg.readOnly);
        latestSourceRef.current = initSource;
        lastSyncedSourceRef.current = initSource;
        inFlightSourceRef.current = null;
        closeAfterFlushRef.current = false;
        readOnlyRef.current = initReadOnly;
        setInitialized(true);
        setPath(msg.path ?? "");
        setLineRange({ start: msg.startLine ?? 0, end: msg.endLine ?? 0 });
        setReadOnly(initReadOnly);
        setSource(initSource);
        setHistory({ undo: [], redo: [] });
        setStatus({ kind: "idle" });
      } else if (msg.type === "applied") {
        const sentSource = inFlightSourceRef.current;
        inFlightSourceRef.current = null;
        if (msg.ok) {
          if (sentSource !== null) lastSyncedSourceRef.current = sentSource;
          if (typeof msg.startLine === "number" && typeof msg.endLine === "number") {
            setLineRange({ start: msg.startLine, end: msg.endLine });
          }
          if (latestSourceRef.current !== lastSyncedSourceRef.current) {
            flushNext();
          } else {
            setStatus({ kind: "saved", text: "Saved" });
            if (closeAfterFlushRef.current) closeDialogNow();
          }
        } else {
          closeAfterFlushRef.current = false;
          setStatus({ kind: "error", text: msg.error ?? "Failed to save" });
        }
      }
    });

    bridge.postMessage(JSON.stringify({ type: "ready" }));
  }, [closeDialogNow, flushNext]);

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

  const handleChangeSource = useCallback(
    (next: string) => {
      const current = latestSourceRef.current;
      if (next === current) return;
      latestSourceRef.current = next;
      setHistory((h) => ({ undo: [...h.undo.slice(-99), current], redo: [] }));
      setSource(next);
      flushNext();
    },
    [flushNext],
  );

  const handleUndo = useCallback(() => {
    setHistory((h) => {
      if (h.undo.length === 0) return h;
      const previous = h.undo[h.undo.length - 1]!;
      const current = latestSourceRef.current;
      latestSourceRef.current = previous;
      setSource(previous);
      flushNext();
      return { undo: h.undo.slice(0, -1), redo: [...h.redo, current] };
    });
  }, [flushNext]);

  const handleRedo = useCallback(() => {
    setHistory((h) => {
      if (h.redo.length === 0) return h;
      const next = h.redo[h.redo.length - 1]!;
      const current = latestSourceRef.current;
      latestSourceRef.current = next;
      setSource(next);
      flushNext();
      return { undo: [...h.undo, current], redo: h.redo.slice(0, -1) };
    });
  }, [flushNext]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        flushNext();
      } else if (e.key === "Escape" && !e.defaultPrevented && !e.isComposing) {
        e.preventDefault();
        requestClose();
      }
    };
    const onFlush = () => flushNext();
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("blur", onFlush);
    window.addEventListener("pagehide", onFlush);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("blur", onFlush);
      window.removeEventListener("pagehide", onFlush);
    };
  }, [flushNext, requestClose]);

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
          onRequestClose={requestClose}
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
        </div>
        <div className={styles.statusRight}>
          {status.kind === "saving" && (
            <span className={`${styles.badge} ${styles.badgeSaving}`}>{status.text}</span>
          )}
          {status.kind === "saved" && (
            <span className={`${styles.badge} ${styles.badgeSaved}`}>{status.text}</span>
          )}
          {status.kind === "error" && (
            <span className={`${styles.badge} ${styles.badgeError}`} role="alert">
              {status.text}
            </span>
          )}
          <span className={styles.hint}>
            {readOnly ? "Read-only · Esc to close" : "Auto-saved · Esc to close"}
          </span>
        </div>
      </footer>
    </div>
  );
}
