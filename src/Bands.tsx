import { useState, type CSSProperties } from "react";
import { Icon } from "./icons";
import { noteTitle, type Note, type Section } from "./api";

interface Band {
  key: string;
  name: string;
  sectionId: string | null;
  notes: Note[];
}

interface Props {
  sections: Section[];
  notes: Note[];
  onOpenNote: (id: string) => void;
  onNewIn: (sectionId: string | null) => void;
}

/** Vista opcional: cada sección es una banda; la abierta muestra sus notas en un carril. */
export function Bands({ sections, notes, onOpenNote, onNewIn }: Props) {
  const bands: Band[] = [
    { key: "pinned", name: "Fijadas", sectionId: null, notes: notes.filter((n) => n.pinned) },
    ...sections.map((s) => ({ key: s.id, name: s.name, sectionId: s.id, notes: notes.filter((n) => n.sectionId === s.id) })),
    { key: "none", name: "Sueltas", sectionId: null, notes: notes.filter((n) => n.sectionId === null) },
  ].filter((b) => b.key !== "pinned" || b.notes.length > 0);

  const [openKey, setOpenKey] = useState<string | null>(null);
  const open = openKey ?? bands.find((b) => b.notes.length > 0)?.key ?? null;

  return (
    <div className="bands">
      {bands.map((b) => {
        const isOpen = b.key === open;
        return (
          <div key={b.key} className={`band leaf${isOpen ? " open hs" : ""}`}>
            <button className="bh" onClick={() => setOpenKey(isOpen ? "" : b.key)} aria-expanded={isOpen}>
              {Icon.chevron("right")}
              {b.name} <small>{b.notes.length}</small>
              {!isOpen && <span className="pv">{b.notes.map(noteTitle).join(" · ")}</span>}
            </button>
            {isOpen && (
              <div className="lane">
                {b.notes.map((n, i) => {
                  const done = n.checklist.filter((i) => i.done).length;
                  return (
                    <button
                      key={n.id}
                      className={`card hs c-${n.color}`}
                      style={{ "--i": i } as CSSProperties}
                      onClick={() => onOpenNote(n.id)}
                    >
                      <div className="in leaf">
                        {noteTitle(n)}
                        <div className="m">
                          <span className="pinned">{n.pinned && <>{Icon.pin(true)} fijada</>}</span>
                          <span>{n.checklist.length > 0 ? `${done}/${n.checklist.length}` : ""}</span>
                        </div>
                      </div>
                    </button>
                  );
                })}
                {b.key !== "pinned" && (
                  <button
                    className="card add"
                    style={{ "--i": b.notes.length } as CSSProperties}
                    onClick={() => onNewIn(b.sectionId)}
                  >
                    <div className="in leaf">
                      {Icon.plus}
                      Nota en {b.name}
                    </div>
                  </button>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
