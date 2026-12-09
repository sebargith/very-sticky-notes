import type { CSSProperties } from "react";
import { noteTitle, splitText, type Note, type Section } from "./api";
import { todayKey, whenLabel } from "./dates";

interface Props {
  notes: Note[];
  sections: Section[];
  onOpenNote: (id: string) => void;
}

/** Tarjetas compartidas por la pestaña del PC y la pantalla de inicio del celular. */
export function CompactNoteGrid({ notes, sections, onOpenNote }: Props) {
  const today = todayKey();
  return (
    <div className="grid">
      {notes.length === 0 && <p className="none">No hay notas aquí.</p>}
      {notes.map((note, i) => {
        const body = splitText(note.text)[1].trim();
        const done = note.checklist.filter((item) => item.done).length;
        const section = sections.find((item) => item.id === note.sectionId)?.name ?? "Suelta";
        const when = whenLabel(note, today);
        return (
          <button
            key={note.id}
            className={`sticky c-${note.color}`}
            style={{ "--i": i } as CSSProperties}
            onClick={() => onOpenNote(note.id)}
            title="Editar nota"
          >
            <b>{noteTitle(note)}</b>
            {body && <p>{body}</p>}
            {when && <em className={`when-tag${note.date! < today && !note.repeat ? " past" : ""}`}>{when}</em>}
            <small>
              {section}
              {note.checklist.length > 0 ? ` · ${done}/${note.checklist.length}` : ""}
            </small>
          </button>
        );
      })}
    </div>
  );
}
