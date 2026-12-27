import { useRef, useState } from "react";
import type { Note, Section } from "./api";
import { todayKey } from "./dates";
import { CompactNoteGrid } from "./CompactNoteGrid";
import { noteInCompactTab, notesForCompactTab } from "./compactNotes";
import { Icon } from "./icons";
import { SyncPanel } from "./SyncPanel";
import { SharedInbox } from "./SharedInbox";
import { useIndicator, useScrollStrip } from "./motion";

interface Props {
  notes: Note[];
  sections: Section[];
  tab: string;
  text: string;
  onText: (text: string) => void;
  onTab: (tab: string) => void;
  onOpenNote: (id: string) => void;
  onNewNote: (sectionId: string | null, pinned: boolean, date?: string | null) => Promise<void>;
  onCapture: (text: string, sectionId: string | null, pinned: boolean, date?: string | null) => Promise<boolean>;
}

/** Inicio móvil con las mismas notas, pestañas y captura del panel pequeño. */
export function RecentNotes({ notes, sections, tab, text, onText, onTab, onOpenNote, onNewNote, onCapture }: Props) {
  const [busy, setBusy] = useState(false);
  const tabs = [
    { key: "recent", label: "Recientes" },
    { key: "shared", label: "Envíos" },
    { key: "agenda", label: "Agenda" },
    { key: "pinned", label: "Fijadas" },
    ...sections.map((section) => ({ key: section.id, label: section.name })),
    { key: "none", label: "Sueltas" },
    { key: "all", label: "Todas" },
  ];
  const current = tabs.find((item) => item.key === tab) ?? tabs[0];
  const sectionId = sections.some((section) => section.id === current.key) ? current.key : null;
  const idxRef = useRef<HTMLElement>(null);
  useIndicator(idxRef, `${current.key}|${tabs.length}`);
  const strip = useScrollStrip(idxRef, current.key);

  const capture = async () => {
    if (busy) return;
    setBusy(true);
    try {
      // En Agenda, lo anotado queda para hoy.
      const date = current.key === "agenda" ? todayKey() : null;
      if (!text.trim()) await onNewNote(sectionId, current.key === "pinned", date);
      else if (await onCapture(text.trim(), sectionId, current.key === "pinned", date)) onText("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="recent-view" aria-label="Inicio de notas">
      <div className="idxw">
        <nav className={`idx${strip.className}`} ref={idxRef} onWheel={strip.onWheel} aria-label="Secciones de notas">
          {tabs.map((item) => (
            <button
              key={item.key}
              className={item.key === current.key ? "on" : undefined}
              aria-pressed={item.key === current.key}
              onClick={() => onTab(item.key)}
            >
              {item.label}
              {item.key !== "recent" && item.key !== "shared" && <small>{notes.filter((note) => noteInCompactTab(note, item.key)).length}</small>}
            </button>
          ))}
        </nav>
      </div>
      <div className="page">
        <SyncPanel home />
        {current.key === "shared" ? <SharedInbox /> : <>
        <CompactNoteGrid key={current.key} notes={notesForCompactTab(notes, current.key)} sections={sections} onOpenNote={onOpenNote} />
        <form className="cap" onSubmit={(event) => { event.preventDefault(); void capture(); }}>
          <input
            value={text}
            onChange={(event) => onText(event.target.value)}
            placeholder={current.key === "recent" ? "Anotar algo nuevo…" : current.key === "agenda" ? "Anotar para hoy…" : `Anotar en ${current.label}…`}
            aria-label="Captura rápida"
            disabled={busy}
          />
          <button type="submit" disabled={busy} title={text.trim() ? "Guardar nota" : "Nueva nota"} aria-label={text.trim() ? "Guardar nota" : "Nueva nota"}>
            {Icon.plus}
          </button>
        </form>
        </>}
      </div>
    </section>
  );
}
