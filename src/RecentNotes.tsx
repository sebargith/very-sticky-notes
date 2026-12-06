import { useState } from "react";
import type { Note, Section } from "./api";
import { CompactNoteGrid } from "./CompactNoteGrid";
import { noteInCompactTab, notesForCompactTab } from "./compactNotes";
import { Icon } from "./icons";

interface Props {
  notes: Note[];
  sections: Section[];
  tab: string;
  text: string;
  onText: (text: string) => void;
  onTab: (tab: string) => void;
  onOpenNote: (id: string) => void;
  onNewNote: (sectionId: string | null, pinned: boolean) => Promise<void>;
  onCapture: (text: string, sectionId: string | null, pinned: boolean) => Promise<boolean>;
}

/** Inicio móvil con las mismas notas, pestañas y captura del panel pequeño. */
export function RecentNotes({ notes, sections, tab, text, onText, onTab, onOpenNote, onNewNote, onCapture }: Props) {
  const [busy, setBusy] = useState(false);
  const tabs = [
    { key: "recent", label: "Recientes" },
    { key: "pinned", label: "Fijadas" },
    ...sections.map((section) => ({ key: section.id, label: section.name })),
    { key: "none", label: "Sueltas" },
    { key: "all", label: "Todas" },
  ];
  const current = tabs.find((item) => item.key === tab) ?? tabs[0];
  const sectionId = sections.some((section) => section.id === current.key) ? current.key : null;

  const capture = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (!text.trim()) await onNewNote(sectionId, current.key === "pinned");
      else if (await onCapture(text.trim(), sectionId, current.key === "pinned")) onText("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="recent-view" aria-label="Inicio de notas">
      <div className="idxw">
        <nav className="idx" aria-label="Secciones de notas">
          {tabs.map((item) => (
            <button
              key={item.key}
              className={item.key === current.key ? "on" : undefined}
              aria-pressed={item.key === current.key}
              onClick={() => onTab(item.key)}
            >
              {item.label}
              {item.key !== "recent" && <small>{notes.filter((note) => noteInCompactTab(note, item.key)).length}</small>}
            </button>
          ))}
        </nav>
      </div>
      <div className="page">
        <CompactNoteGrid notes={notesForCompactTab(notes, current.key)} sections={sections} onOpenNote={onOpenNote} />
        <form className="cap" onSubmit={(event) => { event.preventDefault(); void capture(); }}>
          <input
            value={text}
            onChange={(event) => onText(event.target.value)}
            placeholder={current.key === "recent" ? "Anotar algo nuevo…" : `Anotar en ${current.label}…`}
            aria-label="Captura rápida"
            disabled={busy}
          />
          <button type="submit" disabled={busy} title={text.trim() ? "Guardar nota" : "Nueva nota"} aria-label={text.trim() ? "Guardar nota" : "Nueva nota"}>
            {Icon.plus}
          </button>
        </form>
      </div>
    </section>
  );
}
