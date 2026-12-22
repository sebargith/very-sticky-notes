import { useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { api, COLOR_NAMES, COLORS, type Note, type Section } from "./api";
import { Icon } from "./icons";
import { afterExit, EXIT_MS } from "./motion";
import { ImageButton, NoteImages } from "./NoteImages";
import { RichBody, type BodyHandle } from "./RichBody";
import { useImageInput } from "./images";
import { isAndroid } from "./UpdateBanner";
import { useDraft } from "./useDraft";
import { WhenPicker } from "./WhenPicker";

interface Props {
  note: Note;
  /** Todas las notas, para enlazarlas. */
  notes: Note[];
  sections: Section[];
  position: number;
  total: number;
  autoFocus: boolean;
  onSaved: (n: Note) => void;
  onTrashed: (id: string) => void;
  onError: (e: unknown) => void;
  onOpenNote: (id: string) => void;
}

const dateFmt = new Intl.DateTimeFormat("es", { day: "numeric", month: "short", year: "numeric" });

/** Editor de una nota a pantalla completa. El borrador local manda mientras está abierto. */
export function NoteEditor({ note, notes, sections, position, total, autoFocus, onSaved, onTrashed, onError, onOpenNote }: Props) {
  const d = useDraft(note, onSaved, onError);
  const { draft, change, flush } = d;
  const bodyRef = useRef<BodyHandle>(null);
  const [leaving, setLeaving] = useState(false);
  const dropping = useImageInput((files) => void d.addImages(files));

  const done = draft.checklist.filter((i) => i.done).length;

  return (
    <>
      <div className={`doc c-${draft.color}${leaving ? " leaving" : ""}${dropping ? " dropping" : ""}`}>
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
          {!isAndroid && (
            <button
              className="chip cs"
              onClick={() => void flush().then(() => invoke("float_open", { id: note.id })).catch(onError)}
              title="Dejar esta nota siempre a la vista, en su propia ventana"
            >
              {Icon.float}
              Al escritorio
            </button>
          )}
          <span className="chip cs">creada el {dateFmt.format(draft.createdAt)}</span>
          <span className="nav">
            <kbd className="cs">Alt K</kbd> {position} de {total} <kbd className="cs">Alt J</kbd>
          </span>
        </div>

        <input
          className="title"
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
          onBlur={() => void flush()}
        />
        <div className="rule" />
        <RichBody
          ref={bodyRef}
          className="body"
          value={d.body}
          notes={notes}
          noteId={note.id}
          onChange={d.setBody}
          onBlur={() => void flush()}
          onOpenNote={onOpenNote}
        />
        <NoteImages images={draft.images} onChange={(images) => change({ images }, true)} />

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
                      onChange={(e) => d.updateItem(item.id, { done: e.target.checked })}
                    />
                    <input
                      className="txt"
                      value={item.text}
                      placeholder="Ítem"
                      autoFocus={item.id === d.focusItem}
                      onChange={(e) => d.updateItem(item.id, { text: e.target.value })}
                      onBlur={() => void flush()}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          d.addItem();
                        }
                      }}
                    />
                    <button
                      className="x"
                      title="Quitar ítem"
                      aria-label="Quitar ítem"
                      onClick={() => d.removeItem(item.id)}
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
        <button className="chip cs" onClick={d.addItem}>
          {Icon.list}
          Lista
        </button>
        <ImageButton className="chip cs" onFiles={(files) => void d.addImages(files)}>
          {Icon.image}
          Imagen
        </ImageButton>
        <button className="chip cs" onMouseDown={(e) => e.preventDefault()} onClick={() => bodyRef.current?.bold()} title="Negrita (Ctrl+B)">
          {Icon.bold}
          Negrita
        </button>
        <button className="chip cs" onMouseDown={(e) => e.preventDefault()} onClick={() => bodyRef.current?.link()} title="Enlazar otra nota (o escribe [[ )">
          {Icon.link}
          Enlace
        </button>
        {(
          [
            ["Video", Icon.video],
            ["Esquema", Icon.diagram],
            ["Archivo", Icon.clip],
          ] as const
        ).map(([t, icon]) => (
          <button key={t} className="chip cs" disabled aria-label={t} title={`${t}: próximamente`}>
            {icon}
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
