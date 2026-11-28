import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { api, COLOR_NAMES, COLORS, joinText, splitText, type ChecklistItem, type Note, type Section } from "./api";
import { notifyChanged } from "./sync";

interface Props {
  note: Note;
  sections: Section[];
  autoFocus: boolean;
  onBack: () => void;
  onSaved: (n: Note) => void;
  onTrashed: (id: string) => void;
  onOpenBig: (id: string) => void;
}

const SAVE_DELAY_MS = 400;

/** Editor compacto para la pestaña del borde: lo esencial de una nota, guardado automático. */
export function EdgeEditor({ note, sections, autoFocus, onBack, onSaved, onTrashed, onOpenBig }: Props) {
  const [draft, setDraft] = useState(note);
  const draftRef = useRef(note);
  const dirty = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const [focusItem, setFocusItem] = useState<string | null>(null);
  const [title, body] = splitText(draft.text);

  const flush = useCallback(async () => {
    window.clearTimeout(timer.current);
    if (!dirty.current) return;
    dirty.current = false;
    try {
      onSaved(await api.saveNote(draftRef.current));
      notifyChanged("edge");
    } catch {
      dirty.current = true;
    }
  }, [onSaved]);

  useEffect(() => () => void flush(), [flush]);

  // Si la otra ventana cambió esta nota y aquí no hay cambios pendientes, se adopta la versión nueva.
  useEffect(() => {
    if (dirty.current || note.updatedAt === draftRef.current.updatedAt) return;
    draftRef.current = note;
    setDraft(note);
  }, [note]);

  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [body]);

  const change = (patch: Partial<Note>, now = false) => {
    const next = { ...draftRef.current, ...patch };
    draftRef.current = next;
    setDraft(next);
    dirty.current = true;
    window.clearTimeout(timer.current);
    if (now) void flush();
    else timer.current = window.setTimeout(() => void flush(), SAVE_DELAY_MS);
  };

  const setItems = (checklist: ChecklistItem[]) => change({ checklist });
  const addItem = () => {
    const item = { id: crypto.randomUUID(), text: "", done: false };
    setFocusItem(item.id);
    setItems([...draftRef.current.checklist, item]);
  };
  const updateItem = (id: string, patch: Partial<ChecklistItem>) =>
    setItems(draftRef.current.checklist.map((i) => (i.id === id ? { ...i, ...patch } : i)));

  return (
    <div className={`ee c-${draft.color}`}>
      <div className="ee-bar">
        <button className="cs" onClick={() => void flush().then(onBack)} title="Volver a la lista">
          ‹ volver
        </button>
        <span className="sp" />
        <button
          className={`cs${draft.pinned ? " on" : ""}`}
          onClick={() => change({ pinned: !draft.pinned }, true)}
          title="Fijar arriba"
        >
          {draft.pinned ? "fijada" : "fijar"}
        </button>
        <button className="cs" onClick={() => void flush().then(() => onOpenBig(note.id))} title="Abrir en la ventana grande">
          abrir ↗
        </button>
      </div>

      <div className="ee-scroll">
        <input
          className="ee-title"
          value={title}
          placeholder="Título"
          autoFocus={autoFocus}
          onChange={(e) => change({ text: joinText(e.target.value, body) })}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              bodyRef.current?.focus();
            }
          }}
        />
        <div className="rule" />
        <textarea
          ref={bodyRef}
          className="ee-body"
          value={body}
          placeholder="Escribe aquí…"
          onChange={(e) => change({ text: joinText(title, e.target.value) })}
        />

        {draft.checklist.length > 0 && (
          <ul className="checklist ee-list">
            {draft.checklist.map((item) => (
              <li key={item.id} className={item.done ? "done" : undefined}>
                <input type="checkbox" checked={item.done} onChange={(e) => updateItem(item.id, { done: e.target.checked })} />
                <input
                  className="txt"
                  value={item.text}
                  placeholder="Ítem"
                  autoFocus={item.id === focusItem}
                  onChange={(e) => updateItem(item.id, { text: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      addItem();
                    }
                  }}
                />
                <button className="x" title="Quitar ítem" onClick={() => setItems(draftRef.current.checklist.filter((i) => i.id !== item.id))}>
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}
        <button className="ee-add cs" onClick={addItem}>
          + ítem de lista
        </button>
      </div>

      <div className="ee-foot">
        <select
          className="cs"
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
        <button
          className="trash cs"
          title="Mandar a la papelera"
          onClick={async () => {
            await flush();
            try {
              await api.trashNote(note.id);
              notifyChanged("edge");
              onTrashed(note.id);
            } catch {
              // Se puede reintentar.
            }
          }}
        >
          papelera
        </button>
      </div>
    </div>
  );
}
