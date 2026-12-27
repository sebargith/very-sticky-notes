import { getVersion } from "@tauri-apps/api/app";
import { useHoldUpdate } from "./desktopUpdate";
import { useEffect, useState, type ReactNode } from "react";
import { api, COLOR_NAMES, COLORS, noteTitle, type Color, type Note, type Section } from "./api";
import { Icon } from "./icons";
import { SyncPanel } from "./SyncPanel";

export type SecFilter = { kind: "all" } | { kind: "none" } | { kind: "section"; id: string };

export const secKey = (f: SecFilter) => (f.kind === "section" ? f.id : f.kind);

interface Props {
  sections: Section[];
  /** Notas ya filtradas por búsqueda y color (para las listas de cada sección). */
  bySection: Note[];
  /** Notas ya filtradas por búsqueda y sección (para los conteos de color). */
  byColor: Note[];
  secFilter: SecFilter;
  colorFilter: Color | null;
  selectedId: string | null;
  onSecFilter: (f: SecFilter) => void;
  onColor: (c: Color | null) => void;
  onOpenNote: (id: string) => void;
  onSectionsChanged: () => Promise<void>;
  onError: (e: unknown) => void;
}

export function Sidebar(p: Props) {
  const [shut, setShut] = useState<Record<string, boolean>>({});
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [editing, setEditing] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [newName, setNewName] = useState("");
  useHoldUpdate(editing !== null || newName.length > 0);
  const [version, setVersion] = useState("");
  useEffect(() => {
    getVersion().then(setVersion, () => {});
  }, []);
  const current = secKey(p.secFilter);

  const attempt = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      await p.onSectionsChanged();
    } catch (e) {
      p.onError(e);
    }
  };

  const select = (f: SecFilter) => {
    const k = secKey(f);
    // Un clic en la sección activa abre o cierra su lista; en otra, la activa y la abre.
    setOpen((o) => ({ ...o, [k]: k === current ? !o[k] : true }));
    p.onSecFilter(f);
  };

  const notesOf = (f: SecFilter) =>
    p.bySection.filter((n) =>
      f.kind === "all" ? true : f.kind === "none" ? n.sectionId === null : n.sectionId === f.id,
    );

  const noteList = (f: SecFilter) => {
    if (f.kind === "all") return null;
    const isOpen = !!open[secKey(f)];
    const list = notesOf(f);
    return (
      <div className={`fold${isOpen ? "" : " shut"}`} inert={!isOpen}>
      <div className="list">
        {list.length === 0 && <div className="li empty-li">vacía</div>}
        {list.map((n) => (
          <button
            key={n.id}
            className={`li c-${n.color}${n.id === p.selectedId ? " on" : ""}`}
            onClick={() => p.onOpenNote(n.id)}
          >
            {noteTitle(n)}
          </button>
        ))}
      </div>
      </div>
    );
  };

  const group = (id: string, label: string, body: ReactNode) => (
    <div className={`grp${shut[id] ? " shut" : ""}`}>
      <button className="gh" onClick={() => setShut((s) => ({ ...s, [id]: !s[id] }))} aria-expanded={!shut[id]}>
        {label}
        {Icon.chevron("down")}
      </button>
      <div className={`fold${shut[id] ? " shut" : ""}`} inert={!!shut[id]}>
        <div className="gb">{body}</div>
      </div>
    </div>
  );

  return (
    <aside className="side">
      {group(
        "sec",
        "Secciones",
        <>
          <button className={`ah cs${current === "all" ? " on" : ""}`} onClick={() => select({ kind: "all" })}>
            <span>Todas</span>
            <small>{notesOf({ kind: "all" }).length}</small>
          </button>

          {p.sections.map((s) => {
            const f: SecFilter = { kind: "section", id: s.id };
            return (
              <div key={s.id}>
                <div className="sec">
                  {editing === s.id ? (
                    <input
                      className="field cs"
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
                      className={`ah cs${current === s.id ? " on" : ""}`}
                      onClick={() => select(f)}
                      onDoubleClick={() => setEditing(s.id)}
                      title="Doble clic para renombrar"
                    >
                      <span>{s.name}</span>
                      <small>{notesOf(f).length}</small>
                    </button>
                  )}
                  {confirmId === s.id ? (
                    <button
                      className="x danger"
                      title="Las notas quedan sin sección"
                      onBlur={() => setConfirmId(null)}
                      onClick={() =>
                        void attempt(async () => {
                          await api.deleteSection(s.id);
                          setConfirmId(null);
                          if (current === s.id) p.onSecFilter({ kind: "all" });
                        })
                      }
                    >
                      ¿Borrar?
                    </button>
                  ) : (
                    <button className="x" title="Borrar sección" aria-label="Borrar sección" onClick={() => setConfirmId(s.id)}>
                      {Icon.close}
                    </button>
                  )}
                </div>
                {noteList(f)}
              </div>
            );
          })}

          <button className={`ah cs${current === "none" ? " on" : ""}`} onClick={() => select({ kind: "none" })}>
            <span>Sueltas</span>
            <small>{notesOf({ kind: "none" }).length}</small>
          </button>
          {noteList({ kind: "none" })}

          <form
            style={{ marginTop: 6 }}
            onSubmit={(e) => {
              e.preventDefault();
              const v = newName.trim();
              if (!v) return;
              void attempt(async () => {
                const sec = await api.createSection(v);
                setNewName("");
                select({ kind: "section", id: sec.id });
              });
            }}
          >
            <input
              className="field cs"
              placeholder="+ nueva sección"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
            />
          </form>
        </>,
      )}

      {group(
        "col",
        "Colores",
        <div className="cols">
          {COLORS.map((c) => (
            <button
              key={c}
              className={`ah cs c-${c}${p.colorFilter === c ? " on" : ""}`}
              onClick={() => p.onColor(p.colorFilter === c ? null : c)}
            >
              <i />
              <span>{COLOR_NAMES[c]}</span>
              <small>{p.byColor.filter((n) => n.color === c).length}</small>
            </button>
          ))}
        </div>,
      )}

      <SyncPanel />
      <div className="foot">
        <span>{p.bySection.length} notas</span>
        <span>{version ? `v${version}` : ""}</span>
      </div>
    </aside>
  );
}
