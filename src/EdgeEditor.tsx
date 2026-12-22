import { useRef, useState, type ReactNode } from "react";
import { api, COLOR_NAMES, COLORS, type Note, type Section } from "./api";
import { Icon } from "./icons";
import { useImageInput } from "./images";
import { ImageButton, NoteImages } from "./NoteImages";
import { RichBody, type BodyHandle } from "./RichBody";
import { notifyChanged, type Origin } from "./sync";
import { useDraft } from "./useDraft";
import { afterExit, EXIT_MS } from "./motion";
import { WhenPicker } from "./WhenPicker";

interface Props {
  note: Note;
  /** Todas las notas, para enlazarlas. */
  notes: Note[];
  sections: Section[];
  origin: Origin;
  autoFocus: boolean;
  /** Barra de arriba, distinta en el panel y en la nota suelta. */
  bar: (actions: { note: Note; flush: () => Promise<void>; togglePin: () => void; trash: () => Promise<void> }) => ReactNode;
  /** Sin fecha, sección ni colores: solo la nota. */
  bare?: boolean;
  onSaved: (n: Note) => void;
  onTrashed: (id: string) => void;
  onOpenNote: (id: string) => void;
  /** El cuadro para elegir imágenes está abierto. */
  onPicking?: (open: boolean) => void;
}

/** Editor compacto del panel del borde y de las notas sueltas, con guardado automático. */
export function EdgeEditor({ note, notes, sections, origin, autoFocus, bar, bare, onSaved, onTrashed, onOpenNote, onPicking }: Props) {
  const [error, setError] = useState<string | null>(null);
  const d = useDraft(
    note,
    (n) => {
      setError(null);
      onSaved(n);
      notifyChanged(origin);
    },
    (e) => setError(String(e)),
  );
  const { draft, change, flush } = d;
  const bodyRef = useRef<BodyHandle>(null);
  const [leaving, setLeaving] = useState(false);
  const dropping = useImageInput((files) => void d.addImages(files));

  const trash = async () => {
    await flush();
    setLeaving(true);
    await afterExit(EXIT_MS.leave);
    try {
      await api.trashNote(note.id);
      notifyChanged(origin);
      onTrashed(note.id);
    } catch {
      // Se puede reintentar.
      setLeaving(false);
    }
  };

  return (
    <div className={`ee c-${draft.color}${leaving ? " leaving" : ""}${dropping ? " dropping" : ""}`}>
      {bar({ note: draft, flush, togglePin: () => change({ pinned: !draft.pinned }, true), trash })}

      {!bare && (
        <div className="ee-when">
          <WhenPicker note={draft} onChange={(patch) => change(patch, true)} />
        </div>
      )}
      {error && (
        <p className="ee-error" role="alert">
          {error}
        </p>
      )}

      <div className="paper">
        <input
          className="ee-title"
          value={d.title}
          placeholder="Título"
          autoFocus={autoFocus}
          onChange={(e) => d.setTitle(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              bodyRef.current?.focus();
            }
          }}
        />
        <RichBody
          ref={bodyRef}
          className="ee-body"
          value={d.body}
          notes={notes}
          noteId={note.id}
          onChange={d.setBody}
          onOpenNote={(id) => void flush().then(() => onOpenNote(id))}
        />
        <NoteImages images={draft.images} onChange={(images) => change({ images }, true)} />

        {draft.checklist.length > 0 && (
          <ul className="checklist ee-list">
            {draft.checklist.map((item) => (
              <li key={item.id} className={item.done ? "done" : undefined}>
                <input type="checkbox" checked={item.done} onChange={(e) => d.updateItem(item.id, { done: e.target.checked })} />
                <input
                  className="txt"
                  value={item.text}
                  placeholder="Ítem"
                  autoFocus={item.id === d.focusItem}
                  onChange={(e) => d.updateItem(item.id, { text: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      d.addItem();
                    }
                  }}
                />
                <button className="x" title="Quitar ítem" aria-label="Quitar ítem" onClick={() => d.removeItem(item.id)}>
                  {Icon.close}
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="ee-adds">
          <button className="ee-add" onClick={d.addItem} title="Agregar un ítem de lista">
            {Icon.list}
            Lista
          </button>
          <ImageButton className="ee-add" onFiles={(files) => void d.addImages(files)} onPicking={onPicking}>
            {Icon.image}
            Imagen
          </ImageButton>
          <button className="ee-add" onMouseDown={(e) => e.preventDefault()} onClick={() => bodyRef.current?.bold()} title="Negrita (Ctrl+B)">
            {Icon.bold}
            Negrita
          </button>
          <button className="ee-add" onMouseDown={(e) => e.preventDefault()} onClick={() => bodyRef.current?.link()} title="Enlazar otra nota (o escribe [[ )">
            {Icon.link}
            Enlace
          </button>
        </div>
      </div>

      {!bare && (
      <div className="ee-foot">
        <select
          value={draft.sectionId ?? ""}
          onChange={(e) => change({ sectionId: e.target.value || null }, true)}
          title="Sección"
        >
          <option value="">Suelta</option>
          {sections.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <span className="swatches">
          {COLORS.map((c) => (
            <button
              key={c}
              className={`swatch c-${c}${c === draft.color ? " on" : ""}`}
              title={COLOR_NAMES[c]}
              onClick={() => change({ color: c }, true)}
            />
          ))}
        </span>
      </div>
      )}
    </div>
  );
}
