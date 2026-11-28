import { useCallback, useEffect, useRef, useState } from "react";
import { api, type Note, type Scope, type Section } from "./api";
import { NoteCard } from "./NoteCard";
import "./App.css";

const scopeKey = (s: Scope) => (s.kind === "section" ? `section:${s.id}` : s.kind);

export default function App() {
  const [sections, setSections] = useState<Section[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [scope, setScope] = useState<Scope>({ kind: "all" });
  const [query, setQuery] = useState("");
  const [focusId, setFocusId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const onError = useCallback((e: unknown) => setError(String(e)), []);

  const loadSections = useCallback(async () => {
    try {
      setSections(await api.listSections());
    } catch (e) {
      onError(e);
    }
  }, [onError]);

  const loadNotes = useCallback(async () => {
    try {
      setNotes(await api.listNotes(scope, query));
    } catch (e) {
      onError(e);
    }
  }, [scope, query, onError]);

  useEffect(() => void loadSections(), [loadSections]);

  useEffect(() => {
    const t = window.setTimeout(() => void loadNotes(), query ? 150 : 0);
    return () => window.clearTimeout(t);
  }, [loadNotes, query]);

  const inTrash = scope.kind === "trash";

  const newNote = useCallback(async () => {
    if (inTrash) return;
    try {
      const n = await api.createNote(scope.kind === "section" ? scope.id : null);
      setQuery("");
      setFocusId(n.id);
      await loadNotes();
    } catch (e) {
      onError(e);
    }
  }, [scope, inTrash, loadNotes, onError]);

  // Atajos: Ctrl+N nueva nota, Ctrl+K buscar.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.altKey || e.shiftKey) return;
      const k = e.key.toLowerCase();
      if (k === "n") {
        e.preventDefault();
        void newNote();
      } else if (k === "k") {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [newNote]);

  const sectionsChanged = async () => {
    await loadSections();
    await loadNotes();
  };

  return (
    <div className="app">
      <Sidebar
        sections={sections}
        scope={scope}
        onSelect={(s) => {
          setScope(s);
          setFocusId(null);
        }}
        onChanged={sectionsChanged}
        onError={onError}
      />

      <main className="main">
        <header className="toolbar">
          <input
            ref={searchRef}
            className="search"
            type="search"
            placeholder="Buscar (Ctrl+K)"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {!inTrash && (
            <button className="primary" onClick={() => void newNote()} title="Ctrl+N">
              + Nota
            </button>
          )}
        </header>

        {error && (
          <div className="error" role="alert">
            {error}
            <button className="icon" onClick={() => setError(null)} title="Cerrar">
              ×
            </button>
          </div>
        )}

        {notes.length === 0 ? (
          <p className="empty">
            {query
              ? "Nada coincide con la búsqueda."
              : inTrash
                ? "La papelera está vacía. Las notas se borran solas a los 30 días."
                : "No hay notas aquí. Crea una con Ctrl+N."}
          </p>
        ) : (
          <section className="grid" key={scopeKey(scope)}>
            {notes.map((n) => (
              <NoteCard
                key={n.id}
                note={n}
                sections={sections}
                inTrash={inTrash}
                autoFocus={n.id === focusId}
                onStructureChange={() => void loadNotes()}
                onError={onError}
              />
            ))}
          </section>
        )}
      </main>
    </div>
  );
}

interface SidebarProps {
  sections: Section[];
  scope: Scope;
  onSelect: (s: Scope) => void;
  onChanged: () => Promise<void>;
  onError: (e: unknown) => void;
}

function Sidebar({ sections, scope, onSelect, onChanged, onError }: SidebarProps) {
  const [newName, setNewName] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const current = scopeKey(scope);

  const attempt = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      await onChanged();
    } catch (e) {
      onError(e);
    }
  };

  const item = (s: Scope, label: string) => (
    <li>
      <button
        className={`nav${current === scopeKey(s) ? " nav--on" : ""}`}
        onClick={() => onSelect(s)}
      >
        {label}
      </button>
    </li>
  );

  return (
    <nav className="sidebar">
      <h1 className="brand">Very Sticky Notes</h1>
      <ul>
        {item({ kind: "all" }, "Todas")}
        {item({ kind: "unsectioned" }, "Sin sección")}
      </ul>

      <h2 className="sidebar__title">Secciones</h2>
      <ul>
        {sections.map((s) => (
          <li key={s.id} className="section-row">
            {editing === s.id ? (
              <input
                className="section-edit"
                defaultValue={s.name}
                autoFocus
                onBlur={(e) => {
                  setEditing(null);
                  const v = e.target.value.trim();
                  if (v && v !== s.name) void attempt(() => api.renameSection(s.id, v));
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                  if (e.key === "Escape") setEditing(null);
                }}
              />
            ) : (
              <button
                className={`nav${current === `section:${s.id}` ? " nav--on" : ""}`}
                onClick={() => onSelect({ kind: "section", id: s.id })}
                onDoubleClick={() => setEditing(s.id)}
                title="Doble clic para renombrar"
              >
                {s.name}
              </button>
            )}
            {confirmId === s.id ? (
              <button
                className="icon danger"
                title="Las notas quedan sin sección"
                onBlur={() => setConfirmId(null)}
                onClick={() =>
                  void attempt(async () => {
                    await api.deleteSection(s.id);
                    setConfirmId(null);
                    if (current === `section:${s.id}`) onSelect({ kind: "all" });
                  })
                }
              >
                ¿Borrar?
              </button>
            ) : (
              <button className="icon" title="Borrar sección" onClick={() => setConfirmId(s.id)}>
                ×
              </button>
            )}
          </li>
        ))}
      </ul>
      <form
        className="new-section"
        onSubmit={(e) => {
          e.preventDefault();
          const v = newName.trim();
          if (!v) return;
          void attempt(async () => {
            const sec = await api.createSection(v);
            setNewName("");
            onSelect({ kind: "section", id: sec.id });
          });
        }}
      >
        <input
          placeholder="+ Nueva sección"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
        />
      </form>

      <ul className="sidebar__bottom">{item({ kind: "trash" }, "🗑 Papelera")}</ul>
    </nav>
  );
}
