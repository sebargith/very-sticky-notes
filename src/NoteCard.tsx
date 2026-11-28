import { useCallback, useEffect, useRef, useState } from "react";
import { api, COLORS, type ChecklistItem, type Color, type Note, type Section } from "./api";

interface Props {
  note: Note;
  sections: Section[];
  inTrash: boolean;
  autoFocus: boolean;
  /** Se llama tras un cambio que altera el orden o la visibilidad (fijar, mover, borrar). */
  onStructureChange: () => void;
  onError: (e: unknown) => void;
}

const SAVE_DELAY_MS = 400;

export function NoteCard({ note, sections, inTrash, autoFocus, onStructureChange, onError }: Props) {
  // El borrador local manda mientras la tarjeta está montada: así escribir nunca se pisa con una recarga.
  const [draft, setDraft] = useState(note);
  const draftRef = useRef(note);
  const dirty = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const flush = useCallback(async () => {
    window.clearTimeout(timer.current);
    if (!dirty.current) return;
    dirty.current = false;
    try {
      await api.saveNote(draftRef.current);
    } catch (e) {
      dirty.current = true;
      onError(e);
    }
  }, [onError]);

  // Guarda lo pendiente al desmontar (cambio de sección, búsqueda, cierre).
  useEffect(() => () => void flush(), [flush]);

  const change = (patch: Partial<Note>, structural = false) => {
    const next = { ...draftRef.current, ...patch };
    draftRef.current = next;
    setDraft(next);
    dirty.current = true;
    window.clearTimeout(timer.current);
    if (structural) {
      void flush().then(onStructureChange);
    } else {
      timer.current = window.setTimeout(() => void flush(), SAVE_DELAY_MS);
    }
  };

  const [focusItem, setFocusItem] = useState<string | null>(null);
  const setItems = (checklist: ChecklistItem[]) => change({ checklist });
  const addItem = () => {
    const item = newItem();
    setFocusItem(item.id);
    setItems([...draftRef.current.checklist, item]);
  };
  const updateItem = (id: string, patch: Partial<ChecklistItem>) =>
    setItems(draftRef.current.checklist.map((i) => (i.id === id ? { ...i, ...patch } : i)));

  const run = (action: () => Promise<void>) => async () => {
    try {
      await flush();
      await action();
      onStructureChange();
    } catch (e) {
      onError(e);
    }
  };

  return (
    <article className={`note note--${draft.color}${draft.pinned ? " note--pinned" : ""}`}>
      <textarea
        className="note__text"
        value={draft.text}
        placeholder="Escribe algo…"
        autoFocus={autoFocus}
        readOnly={inTrash}
        onChange={(e) => change({ text: e.target.value })}
        onBlur={() => void flush()}
      />

      {draft.checklist.length > 0 && (
        <ul className="checklist">
          {draft.checklist.map((item) => (
            <li key={item.id} className={item.done ? "checklist__item--done" : undefined}>
              <input
                type="checkbox"
                checked={item.done}
                disabled={inTrash}
                onChange={(e) => updateItem(item.id, { done: e.target.checked })}
              />
              <input
                className="checklist__text"
                value={item.text}
                readOnly={inTrash}
                placeholder="Ítem"
                autoFocus={item.id === focusItem}
                onChange={(e) => updateItem(item.id, { text: e.target.value })}
                onBlur={() => void flush()}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    addItem();
                  }
                }}
              />
              {!inTrash && (
                <button
                  className="icon"
                  title="Quitar ítem"
                  onClick={() => setItems(draft.checklist.filter((i) => i.id !== item.id))}
                >
                  ×
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      <footer className="note__bar">
        {inTrash ? (
          <>
            <button onClick={run(() => api.restoreNote(note.id))}>Restaurar</button>
            {confirmDelete ? (
              <button className="danger" onClick={run(() => api.deleteNoteForever(note.id))}>
                ¿Borrar para siempre?
              </button>
            ) : (
              <button onClick={() => setConfirmDelete(true)}>Borrar</button>
            )}
          </>
        ) : (
          <>
            <button
              className={`icon${draft.pinned ? " icon--on" : ""}`}
              title={draft.pinned ? "Desfijar" : "Fijar arriba"}
              onClick={() => change({ pinned: !draft.pinned }, true)}
            >
              📌
            </button>
            <button
              className="icon"
              title="Agregar checklist"
              onClick={addItem}
            >
              ☑
            </button>
            <div className="swatches">
              {COLORS.map((c: Color) => (
                <button
                  key={c}
                  className={`swatch swatch--${c}${c === draft.color ? " swatch--on" : ""}`}
                  title={c}
                  onClick={() => change({ color: c })}
                />
              ))}
            </div>
            <select
              value={draft.sectionId ?? ""}
              title="Mover a sección"
              onChange={(e) => change({ sectionId: e.target.value || null }, true)}
            >
              <option value="">Sin sección</option>
              {sections.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <button className="icon" title="Mandar a la papelera" onClick={run(() => api.trashNote(note.id))}>
              🗑
            </button>
          </>
        )}
      </footer>
    </article>
  );
}

function newItem(): ChecklistItem {
  return { id: crypto.randomUUID(), text: "", done: false };
}
