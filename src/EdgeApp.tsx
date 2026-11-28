import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, noteTitle, type Note, type Section } from "./api";
import { notifyChanged, onChanged, onEvent } from "./sync";

const OPEN_DELAY_MS = 150;
const CLOSE_DELAY_MS = 400;

/** Pestaña del borde: lengüeta plegada que se despliega al pasar el mouse. */
export function EdgeApp() {
  const [expanded, setExpanded] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [tab, setTab] = useState<string>("pinned");
  const [notes, setNotes] = useState<Note[]>([]);
  const [sections, setSections] = useState<Section[]>([]);
  const [text, setText] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const timers = useRef<{ open?: number; close?: number }>({});
  const state = useRef({ expanded: false, pinned: false, capturing: false, text: "" });
  state.current.pinned = pinned;
  state.current.text = text;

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
    await invoke("edge_set_expanded", { expanded: true }).catch(() => {});
    setExpanded(true);
    void load();
  }, [load]);

  const collapse = useCallback(async () => {
    if (!state.current.expanded) return;
    state.current.expanded = false;
    state.current.capturing = false;
    setExpanded(false);
    inputRef.current?.blur();
    await invoke("edge_set_expanded", { expanded: false }).catch(() => {});
  }, []);

  useEffect(() => {
    void load();
    const offChanged = onChanged("edge", () => void load());
    const offCapture = onEvent("edge-capture", () => {
      state.current.capturing = true;
      state.current.expanded = true; // Rust ya la desplegó.
      setExpanded(true);
      void load();
      window.setTimeout(() => inputRef.current?.focus(), 50);
    });
    return () => {
      offChanged();
      offCapture();
    };
  }, [load]);

  const onEnter = () => {
    window.clearTimeout(timers.current.close);
    if (!state.current.expanded) timers.current.open = window.setTimeout(() => void expand(), OPEN_DELAY_MS);
  };

  const onLeave = () => {
    window.clearTimeout(timers.current.open);
    timers.current.close = window.setTimeout(() => {
      const s = state.current;
      const typing = document.activeElement === inputRef.current && s.text.trim() !== "";
      if (s.pinned || s.capturing || typing) return;
      void collapse();
    }, CLOSE_DELAY_MS);
  };

  const sectionName = (id: string | null) => sections.find((s) => s.id === id)?.name ?? "Suelta";

  const tabs = [
    { key: "pinned", label: "Fijadas" },
    ...sections.slice(0, 6).map((s) => ({ key: s.id, label: s.name })),
    { key: "none", label: "Sueltas" },
    { key: "all", label: "Todas" },
  ];

  const list = notes.filter((n) =>
    tab === "pinned" ? n.pinned : tab === "all" ? true : tab === "none" ? n.sectionId === null : n.sectionId === tab,
  );
  const current = tabs.find((t) => t.key === tab) ?? tabs[0];
  const pinnedCount = notes.filter((n) => n.pinned).length;

  const capture = async () => {
    const t = text.trim();
    if (!t) return;
    try {
      const sectionId = sections.some((s) => s.id === tab) ? tab : null;
      const n = await api.createNote(sectionId);
      await api.saveNote({ ...n, text: t, pinned: tab === "pinned" });
      setText("");
      notifyChanged("edge");
      await load();
      if (state.current.capturing) void collapse();
    } catch {
      // Se reintenta con el siguiente Enter.
    }
  };

  const open = (id: string) => {
    void invoke("show_main", { noteId: id }).catch(() => {});
    void collapse();
  };

  return (
    <div className="edge-root" onMouseEnter={onEnter} onMouseLeave={onLeave}>
      {!expanded ? (
        <div className="ctabw hs">
          <div className="ctab" title={`${pinnedCount} fijadas`}>
            {pinnedCount}
          </div>
        </div>
      ) : (
        <div className="epw hs">
          <div className="epanel">
            <nav className="vt">
              {tabs.map((t) => (
                <button key={t.key} className={t.key === current.key ? "on" : undefined} onClick={() => setTab(t.key)}>
                  {t.label}
                </button>
              ))}
            </nav>
            <div className="ep">
              <div className="top">
                <b>{current.label}</b>
                <span>{list.length}</span>
                <button
                  className={`pin cs${pinned ? " on" : ""}`}
                  title={pinned ? "Soltar: se plegará al salir" : "Fijar abierta"}
                  onClick={() => setPinned(!pinned)}
                >
                  {pinned ? "fijada" : "fijar"}
                </button>
              </div>
              <div className="minis">
                {list.length === 0 && <p className="none">No hay notas aquí.</p>}
                {list.map((n) => {
                  const done = n.checklist.filter((i) => i.done).length;
                  return (
                    <button key={n.id} className={`mini hs c-${n.color}`} onClick={() => open(n.id)}>
                      <div className="in leaf">
                        {noteTitle(n)}
                        <small>
                          {sectionName(n.sectionId)}
                          {n.checklist.length > 0 ? ` · ${done}/${n.checklist.length}` : ""}
                        </small>
                      </div>
                    </button>
                  );
                })}
              </div>
              <input
                ref={inputRef}
                className="q cs"
                value={text}
                placeholder={`anotar en ${current.label.toLowerCase()}…`}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void capture();
                  if (e.key === "Escape") void collapse();
                }}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
