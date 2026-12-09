import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  api,
  COLOR_NAMES,
  COLORS,
  joinText,
  splitText,
  type ChecklistItem,
  type Note,
  type Section,
} from "./api";
import { Icon } from "./icons";
import { afterExit, EXIT_MS } from "./motion";
import { WhenPicker } from "./WhenPicker";

interface Props {
  note: Note;
  sections: Section[];
  position: number;
  total: number;
  autoFocus: boolean;
  onSaved: (n: Note) => void;
  onTrashed: (id: string) => void;
  onError: (e: unknown) => void;
}

const SAVE_DELAY_MS = 400;
const dateFmt = new Intl.DateTimeFormat("es", { day: "numeric", month: "short", year: "numeric" });

/** Editor de una nota a pantalla completa. El borrador local manda mientras está abierto. */
export function NoteEditor({ note, sections, position, total, autoFocus, onSaved, onTrashed, onError }: Props) {
  const [draft, setDraft] = useState(note);
  const draftRef = useRef(note);
  const dirty = useRef(false);
  const timer = useRef<number | undefined>(undefined);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const [focusItem, setFocusItem] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [title, body] = splitText(draft.text);

  const flush = useCallback(async () => {
    window.clearTimeout(timer.current);
    if (!dirty.current) return;
    dirty.current = false;
    try {
      onSaved(await api.saveNote(draftRef.current));
    } catch (e) {
      dirty.current = true;
      onError(e);
    }
  }, [onSaved, onError]);

  useEffect(() => () => void flush(), [flush]);

  // Si la otra ventana cambió esta nota y aquí no hay cambios pendientes, se adopta la versión nueva.
  useEffect(() => {
    if (dirty.current || note.updatedAt === draftRef.current.updatedAt) return;
    draftRef.current = note;
    setDraft(note);
  }, [note]);

  // El cuerpo crece con el texto, como un documento.
  useLayoutEffect(() => {
    const el = bodyRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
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

  const done = draft.checklist.filter((i) => i.done).length;

  return (
    <>
      <div className={`doc c-${draft.color}${leaving ? " leaving" : ""}`}>
        <div className="crumbs">
          <label className="chip cs">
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
          </label>
          <span className="chip cs">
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
            {COLOR_NAMES[draft.color]}
          </span>
          <button
            className={`chip cs${draft.pinned ? " on" : ""}`}
            onClick={() => change({ pinned: !draft.pinned }, true)}
            title="Fijar arriba"
          >
            {Icon.pin(draft.pinned)}
            {draft.pinned ? "Fijada" : "Fijar"}
          </button>
          <span className={`chip cs when-chip${draft.date ? " set" : ""}`}>
            <WhenPicker note={draft} onChange={(patch) => change(patch, true)} />
          </span>
          <span className="chip cs">creada el {dateFmt.format(draft.createdAt)}</span>
          <span className="nav">
            <kbd className="cs">Alt K</kbd> {position} de {total} <kbd className="cs">Alt J</kbd>
          </span>
        </div>

        <input
          className="title"
          value={title}
          placeholder="Título"
          autoFocus={autoFocus}
          onChange={(e) => change({ text: joinText(e.target.value.replace(/\n/g, " "), body) })}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              bodyRef.current?.focus();
            }
          }}
          onBlur={() => void flush()}
        />
        <div className="rule" />
        <textarea
          ref={bodyRef}
          className="body"
          value={body}
          placeholder="Escribe aquí…"
          onChange={(e) => change({ text: joinText(title, e.target.value) })}
          onBlur={() => void flush()}
        />

        {draft.checklist.length > 0 && (
          <div className="blk hs">
            <div className="in leaf">
              <div className="tt">
                <span>Lista</span>
                <span>
                  {done} de {draft.checklist.length}
                </span>
              </div>
              <ul className="checklist">
                {draft.checklist.map((item) => (
                  <li key={item.id} className={item.done ? "done" : undefined}>
                    <input
                      type="checkbox"
                      checked={item.done}
                      onChange={(e) => updateItem(item.id, { done: e.target.checked })}
                    />
                    <input
                      className="txt"
                      value={item.text}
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
                    <button
                      className="x"
                      title="Quitar ítem"
                      aria-label="Quitar ítem"
                      onClick={() => setItems(draftRef.current.checklist.filter((i) => i.id !== item.id))}
                    >
                      {Icon.close}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}
      </div>

      <div className="ins">
        <span>Insertar</span>
        <button className="chip cs" onClick={addItem}>
          {Icon.list}
          Lista
        </button>
        {(
          [
            ["Imagen", Icon.image],
            ["Video", Icon.video],
            ["Esquema", Icon.diagram],
            ["Archivo", Icon.clip],
          ] as const
        ).map(([t, icon]) => (
          <button key={t} className="chip cs" disabled title="Próximamente: adjuntos guardados y cifrados en el dispositivo">
            {icon}
            {t}
          </button>
        ))}
        <span className="sp" />
        <button
          className="chip cs trash"
          onClick={async () => {
            try {
              await flush();
              // La hoja se despega antes de irse a la papelera.
              setLeaving(true);
              await afterExit(EXIT_MS.leave);
              await api.trashNote(note.id);
              onTrashed(note.id);
            } catch (e) {
              setLeaving(false);
              onError(e);
            }
          }}
        >
          {Icon.trash}
          Mandar a la papelera
        </button>
      </div>
    </>
  );
}
