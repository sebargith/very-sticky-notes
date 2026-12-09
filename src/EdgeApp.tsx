import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, sortNotes, type Note, type Section } from "./api";
import { todayKey } from "./dates";
import { CompactNoteGrid } from "./CompactNoteGrid";
import { noteInCompactTab, notesForCompactTab } from "./compactNotes";
import { EdgeEditor } from "./EdgeEditor";
import { shouldCollapse } from "./edgeInteraction";
import { Icon } from "./icons";
import { afterExit, EXIT_MS, useIndicator, useScrollStrip } from "./motion";
import { notifyChanged, onChanged, onEvent } from "./sync";

const OPEN_DELAY_MS = 150;
const ACTIVITY_INTERVAL_MS = 100;

interface EdgeActivity {
  pointerNear: boolean;
  focused: boolean;
  outsideClick: boolean;
}

/** Pestaña del borde: lengüeta plegada que se despliega al pasar el mouse. */
export function EdgeApp() {
  const [expanded, setExpanded] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [tab, setTab] = useState<string>("recent");
  const [notes, setNotes] = useState<Note[]>([]);
  const [sections, setSections] = useState<Section[]>([]);
  const [text, setText] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [focusNew, setFocusNew] = useState<string | null>(null);
  /** El panel está bajando antes de plegarse. */
  const [closing, setClosing] = useState(false);
  /** La lista vuelve desde una nota (entra desde la izquierda). */
  const [back, setBack] = useState(false);
  const closeGen = useRef(0);
  const idxRef = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const timers = useRef<{ open?: number }>({});
  const lastNearAt = useRef(0);
  const lastInputAt = useRef(-Infinity);
  const pointerInside = useRef(false);
  const state = useRef({ expanded: false, pinned: false, capturing: false });
  state.current.pinned = pinned;

  const load = useCallback(async () => {
    try {
      const [s, n] = await Promise.all([api.listSections(), api.listNotes({ kind: "all" }, "")]);
      setSections(s);
      setNotes(n);
    } catch {
      // La pestaña no muestra errores; la ventana principal sí.
    }
  }, []);

  const expand = useCallback(async () => {
    if (state.current.expanded) return;
    state.current.expanded = true;
    closeGen.current++;
    setClosing(false);
    setBack(false);
    // Cada apertura empieza en la lista, nunca en el editor anterior.
    setTab("recent");
    setEditingId(null);
    setFocusNew(null);
    lastNearAt.current = performance.now();
    lastInputAt.current = -Infinity;
    await invoke("edge_set_expanded", { expanded: true }).catch(() => {});
    if (!state.current.expanded) return;
    setExpanded(true);
    void load();
  }, [load]);

  const collapse = useCallback(async () => {
    if (!state.current.expanded) return;
    state.current.expanded = false;
    state.current.capturing = false;
    state.current.pinned = false;
    window.clearTimeout(timers.current.open);
    // Primero baja el panel; si mientras tanto se volvió a abrir, no se pliega.
    const gen = ++closeGen.current;
    setClosing(true);
    inputRef.current?.blur();
    await afterExit(EXIT_MS.panel);
    if (gen !== closeGen.current || state.current.expanded) return;
    setClosing(false);
    setPinned(false);
    setExpanded(false);
    setEditingId(null);
    setFocusNew(null);
    inputRef.current?.blur();
    await invoke("edge_set_expanded", { expanded: false }).catch(() => {});
  }, []);

  useEffect(() => {
    void load();
    const offChanged = onChanged("edge", () => void load());
    const offCapture = onEvent("edge-capture", () => {
      state.current.capturing = true;
      state.current.expanded = true; // Rust ya la desplegó.
      closeGen.current++;
      setClosing(false);
      setBack(false);
      setTab("recent");
      setEditingId(null);
      setFocusNew(null);
      lastNearAt.current = performance.now();
      lastInputAt.current = performance.now();
      setExpanded(true);
      void load();
      window.setTimeout(() => {
        if (state.current.expanded) inputRef.current?.focus();
      }, 50);
    });
    // Al pasar a otra aplicación (clic fuera), la pestaña se pliega salvo que esté fijada.
    const onBlur = () => {
      if (!state.current.pinned) void collapse();
    };
    window.addEventListener("blur", onBlur);
    return () => {
      offChanged();
      offCapture();
      window.removeEventListener("blur", onBlur);
    };
  }, [load, collapse]);

  useEffect(() => {
    if (!expanded) return;
    let cancelled = false;
    let busy = false;
    let primed = false;

    const check = async () => {
      if (busy) return;
      const rect = panelRef.current?.getBoundingClientRect();
      if (!rect) return;
      busy = true;
      let activity: EdgeActivity;
      try {
        activity = await invoke<EdgeActivity>("edge_activity", {
          bounds: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
        });
      } catch {
        // Si falla la consulta nativa, salir del DOM todavía permite plegar el panel.
        activity = { pointerNear: pointerInside.current, focused: document.hasFocus(), outsideClick: false };
      } finally {
        busy = false;
      }
      if (cancelled || !state.current.expanded) return;
      const now = performance.now();
      if (activity.pointerNear) lastNearAt.current = now;
      const active = document.activeElement;
      const editableFocused = !!active && !!panelRef.current?.contains(active) &&
        (active.matches("input, textarea, select") || (active instanceof HTMLElement && active.isContentEditable));
      const close = shouldCollapse({
        now, lastNearAt: lastNearAt.current, lastInputAt: lastInputAt.current,
        pointerNear: activity.pointerNear, windowFocused: activity.focused,
        editableFocused, outsideClick: primed && activity.outsideClick,
        pinned: state.current.pinned,
      });
      // Descarta el estado de botones previo a esta apertura.
      primed = true;
      if (close) void collapse();
    };

    void check();
    const timer = window.setInterval(() => void check(), ACTIVITY_INTERVAL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [expanded, collapse]);

  const onEnter = () => {
    pointerInside.current = true;
    lastNearAt.current = performance.now();
    window.clearTimeout(timers.current.open);
    if (!state.current.expanded) timers.current.open = window.setTimeout(() => void expand(), OPEN_DELAY_MS);
  };

  const onLeave = () => {
    pointerInside.current = false;
    window.clearTimeout(timers.current.open);
  };

  const markInputActivity = () => { lastInputAt.current = performance.now(); };

  const tabs = [
    { key: "recent", label: "Recientes" },
    { key: "agenda", label: "Agenda" },
    { key: "pinned", label: "Fijadas" },
    ...sections.slice(0, 6).map((s) => ({ key: s.id, label: s.name })),
    { key: "none", label: "Sueltas" },
    { key: "all", label: "Todas" },
  ];

  const list = notesForCompactTab(notes, tab);
  const current = tabs.find((t) => t.key === tab) ?? tabs[0];
  const pinnedCount = notes.filter((n) => n.pinned).length;
  useIndicator(idxRef, `${expanded}|${current.key}|${tabs.length}`);
  const strip = useScrollStrip(idxRef, `${expanded}|${current.key}`);

  const capture = async () => {
    const t = text.trim();
    if (!t) return;
    try {
      const sectionId = sections.some((s) => s.id === tab) ? tab : null;
      const n = await api.createNote(sectionId);
      // En Agenda, lo anotado queda para hoy.
      await api.saveNote({ ...n, text: t, pinned: tab === "pinned", date: tab === "agenda" ? todayKey() : null });
      setText("");
      notifyChanged("edge");
      await load();
      if (state.current.capturing) void collapse();
    } catch {
      // Se reintenta con el siguiente Enter.
    }
  };

  /** Abre la ventana grande; con una nota, la deja abierta en ella. */
  const openBig = (id?: string) => {
    void invoke("show_main", { noteId: id ?? null }).catch(() => {});
    void collapse();
  };

  const newNote = async () => {
    try {
      const sectionId = sections.some((s) => s.id === tab) ? tab : null;
      let n = await api.createNote(sectionId);
      if (tab === "pinned" || tab === "agenda")
        n = await api.saveNote({ ...n, pinned: tab === "pinned", date: tab === "agenda" ? todayKey() : null });
      setNotes((ns) => sortNotes([n, ...ns]));
      notifyChanged("edge");
      setFocusNew(n.id);
      setEditingId(n.id);
    } catch {
      // Se puede reintentar.
    }
  };

  const editing = editingId ? notes.find((n) => n.id === editingId) : undefined;

  const countOf = (key: string) => notes.filter((n) => noteInCompactTab(n, key)).length;

  return (
    <div
      className="edge-root"
      onMouseEnter={onEnter}
      onMouseLeave={onLeave}
      onInputCapture={markInputActivity}
      onKeyDownCapture={markInputActivity}
      onFocusCapture={markInputActivity}
    >
      {!expanded ? (
        <div className="ctabw hs">
          <div className="ctab" title={`${pinnedCount} fijadas`}>
            <span className="count" key={pinnedCount}>
              {pinnedCount}
            </span>
          </div>
        </div>
      ) : (
        <div className={`epw hs${closing ? " closing" : ""}`}>
          <div className="epanel" ref={panelRef}>
            <div className="idxw">
              <nav className={`idx${strip.className}`} ref={idxRef} onWheel={strip.onWheel}>
                {tabs.map((t) => (
                  <button
                    key={t.key}
                    className={t.key === current.key ? "on" : undefined}
                    onClick={() => {
                      setTab(t.key);
                      setEditingId(null);
                      setBack(false);
                    }}
                  >
                    {t.label}
                    {t.key !== "recent" && <small>{countOf(t.key)}</small>}
                  </button>
                ))}
              </nav>
              <button
                className="big"
                title="Abrir la ventana grande"
                onClick={() => openBig(editing?.id)}
              >
                {Icon.expand}
                Ampliar
              </button>
              <button
                className={`keep${pinned ? " on" : ""}`}
                title={pinned ? "Se queda abierta. Clic para que se pliegue al salir" : "Dejar abierta"}
                onClick={() => setPinned(!pinned)}
              >
                {Icon.lock(pinned)}
              </button>
            </div>
            <div className="page">
              {editing ? (
                <EdgeEditor
                  key={editing.id}
                  note={editing}
                  sections={sections}
                  backLabel={current.label}
                  autoFocus={editing.id === focusNew}
                  onBack={() => {
                    setBack(true);
                    setEditingId(null);
                  }}
                  onSaved={(n) => setNotes((ns) => sortNotes(ns.map((x) => (x.id === n.id ? n : x))))}
                  onTrashed={(id) => {
                    setNotes((ns) => ns.filter((x) => x.id !== id));
                    setBack(true);
                    setEditingId(null);
                  }}
                  onOpenBig={openBig}
                />
              ) : (
                <div className={`listpane${back ? " back" : ""}`}>
                  <CompactNoteGrid key={current.key} notes={list} sections={sections} onOpenNote={setEditingId} />
                  <div className="cap">
                    <input
                      ref={inputRef}
                      value={text}
                      placeholder={current.key === "recent" ? "Anotar algo nuevo…" : current.key === "agenda" ? "Anotar para hoy…" : `Anotar en ${current.label}…`}
                      onChange={(e) => setText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void capture();
                        if (e.key === "Escape") void collapse();
                      }}
                    />
                    <button
                      title={text.trim() ? "Guardar la nota" : "Nota nueva en esta pestaña"}
                      onClick={() => void (text.trim() ? capture() : newNote())}
                    >
                      {Icon.plus}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
