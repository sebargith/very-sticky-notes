import { useEffect, useRef, useState, type CSSProperties } from "react";
import { noteTitle, splitText, type Note, type Section } from "./api";
import { todayKey, whenLabel } from "./dates";
import { Icon } from "./icons";
import { CardImage } from "./NoteImages";
import { plain } from "./richText";

/** Acciones sin abrir la nota (solo en la pestaña del PC, donde hay mouse). */
export interface QuickActions {
  onFloat: (note: Note) => void;
  onPin: (note: Note) => void;
  onTrash: (note: Note) => void;
  onToggleItem: (note: Note, itemId: string) => void;
}

interface Props {
  notes: Note[];
  sections: Section[];
  onOpenNote: (id: string) => void;
  quick?: QuickActions;
  empty?: string;
}

const ITEMS_SHOWN = 3;
/** Un ítem recién marcado se queda un momento a la vista, por si fue un error. */
const TICKED_MS = 1400;

function Card({ note, index, section, today, onOpen, quick }: {
  note: Note;
  index: number;
  section: string;
  today: string;
  onOpen: () => void;
  quick?: QuickActions;
}) {
  const [ticked, setTicked] = useState<string[]>([]);
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);

  const body = plain(splitText(note.text)[1]).trim();
  const done = note.checklist.filter((item) => item.done).length;
  const when = whenLabel(note, today);
  const items = quick ? note.checklist.filter((i) => !i.done || ticked.includes(i.id)).slice(0, ITEMS_SHOWN) : [];

  const toggle = (id: string) => {
    setTicked((t) => [...t, id]);
    timers.current.push(window.setTimeout(() => setTicked((t) => t.filter((x) => x !== id)), TICKED_MS));
    quick?.onToggleItem(note, id);
  };

  return (
    <div className={`sticky c-${note.color}${items.length ? " with-items" : ""}`} style={{ "--i": index } as CSSProperties}>
      {/* El botón cubre la ficha entera; las acciones van encima. */}
      <button className="sticky-open" onClick={onOpen} title="Editar nota" aria-label={`Editar ${noteTitle(note)}`} />
      {note.images.length > 0 && <CardImage images={note.images} />}
      <b>{noteTitle(note)}</b>
      {body && <p>{body}</p>}
      {items.length > 0 && (
        <span className="mini checklist">
          {items.map((i) => (
            <label key={i.id} className={i.done ? "done" : undefined}>
              <input type="checkbox" checked={i.done} onChange={() => toggle(i.id)} />
              <span>{i.text || "Ítem"}</span>
            </label>
          ))}
        </span>
      )}
      {when && <em className={`when-tag${note.date! < today && !note.repeat ? " past" : ""}`}>{when}</em>}
      <small>
        {note.pinned && quick && <span className="pin-mark" title="Fijada">{Icon.pin(true)}</span>}
        {section}
        {note.checklist.length > 0 ? ` · ${done}/${note.checklist.length}` : ""}
      </small>
      {quick && (
        <span className="quick">
          <button onClick={() => quick.onFloat(note)} title="Dejar en el escritorio, siempre a la vista" aria-label="Dejar en el escritorio">
            {Icon.float}
          </button>
          <button onClick={() => quick.onPin(note)} title={note.pinned ? "Soltar" : "Fijar arriba"} aria-label={note.pinned ? "Soltar" : "Fijar arriba"}>
            {Icon.pin(note.pinned)}
          </button>
          <button className="danger" onClick={() => quick.onTrash(note)} title="Mandar a la papelera" aria-label="Mandar a la papelera">
            {Icon.trash}
          </button>
        </span>
      )}
    </div>
  );
}

/** Tarjetas compartidas por la pestaña del PC y la pantalla de inicio del celular. */
export function CompactNoteGrid({ notes, sections, onOpenNote, quick, empty = "No hay notas aquí." }: Props) {
  const today = todayKey();
  return (
    <div className="grid">
      {notes.length === 0 && <p className="none">{empty}</p>}
      {notes.map((note, i) => (
        <Card
          key={note.id}
          note={note}
          index={i}
          section={sections.find((item) => item.id === note.sectionId)?.name ?? "Suelta"}
          today={today}
          onOpen={() => onOpenNote(note.id)}
          quick={quick}
        />
      ))}
    </div>
  );
}
