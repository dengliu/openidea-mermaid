import { useCallback, useEffect, useRef, useState } from "react";
import { MermaidVisualEditor } from "./MermaidVisualEditor";
import { renderMermaidSvg } from "./mermaidRenderer";
import { useOpenideaTheme } from "./themeSync";
import styles from "./DialogApp.module.css";

const FALLBACK_STARTER = "flowchart LR\n  Client[Client] --> Service[Service]\n  Service --> Store[(Database)]";

export function CustomEditorApp() {
  const themeKey = useOpenideaTheme();
  const [loaded, setLoaded] = useState(false);
  const [readOnly, setReadOnly] = useState(false);
  const [source, setSource] = useState("");
  const [history, setHistory] = useState<{ undo: string[]; redo: string[] }>({ undo: [], redo: [] });
  const [svgState, setSvgState] = useState<{ svg?: string; error?: string }>({});
  const versionRef = useRef(0);
  const sourceRef = useRef("");
  const writeChainRef = useRef<Promise<void>>(Promise.resolve());

  sourceRef.current = source;

  useEffect(() => {
    const docApi = window.openidea?.document;
    if (!docApi) {
      setLoaded(true);
      setSource(FALLBACK_STARTER);
      return;
    }

    let alive = true;
    void docApi.get().then((initial) => {
      if (!alive) return;
      versionRef.current = initial.version;
      setReadOnly(Boolean(initial.readOnly));
      setSource(initial.text);
      setLoaded(true);
    });

    docApi.onChange((state) => {
      if (!alive) return;
      if (state.version <= versionRef.current) return;
      versionRef.current = state.version;
      setSource(state.text);
    });

    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!loaded) return;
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
  }, [loaded, source, themeKey]);

  const pushToDocument = useCallback((nextText: string) => {
    const docApi = window.openidea?.document;
    if (!docApi) return;
    writeChainRef.current = writeChainRef.current
      .then(async () => {
        const res = await docApi.replace(versionRef.current, nextText);
        versionRef.current = res.version;
      })
      .catch(async () => {
        // Re-sync version on conflict and retry once with latest text.
        const fresh = await docApi.get();
        versionRef.current = fresh.version;
        if (sourceRef.current !== fresh.text) {
          const res = await docApi.replace(versionRef.current, sourceRef.current);
          versionRef.current = res.version;
        }
      });
  }, []);

  const handleChangeSource = useCallback(
    (next: string) => {
      setSource((current) => {
        if (next === current) return current;
        setHistory((h) => ({ undo: [...h.undo.slice(-99), current], redo: [] }));
        return next;
      });
      pushToDocument(next);
    },
    [pushToDocument],
  );

  const handleUndo = useCallback(() => {
    setHistory((h) => {
      if (h.undo.length === 0) return h;
      const previous = h.undo[h.undo.length - 1]!;
      const current = sourceRef.current;
      setSource(previous);
      pushToDocument(previous);
      return { undo: h.undo.slice(0, -1), redo: [...h.redo, current] };
    });
  }, [pushToDocument]);

  const handleRedo = useCallback(() => {
    setHistory((h) => {
      if (h.redo.length === 0) return h;
      const next = h.redo[h.redo.length - 1]!;
      const current = sourceRef.current;
      setSource(next);
      pushToDocument(next);
      return { undo: [...h.undo, current], redo: h.redo.slice(0, -1) };
    });
  }, [pushToDocument]);

  if (!loaded) {
    return (
      <div className={styles.shell}>
        <div className={styles.loading}>Loading Mermaid file…</div>
      </div>
    );
  }

  return (
    <div className={styles.shell} data-mermaid-custom-editor="">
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
    </div>
  );
}
