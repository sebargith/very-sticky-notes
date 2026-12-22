import { openUrl } from "@tauri-apps/plugin-opener";
import { useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type Ref } from "react";
import { noteTitle, type Note } from "./api";
import { findLinked, hasFormat, linkQuery, linkTo, parse } from "./richText";

export interface BodyHandle {
  focus: () => void;
  bold: () => void;
  link: () => void;
}

interface Props {
  ref?: Ref<BodyHandle>;
  className: string;
  value: string;
  /** Notas que se pueden enlazar. */
  notes: Note[];
  noteId: string;
  onChange: (text: string) => void;
  onBlur?: () => void;
  onOpenNote: (id: string) => void;
}

const PICKER_LIMIT = 6;

/** Posición en el texto original que corresponde a un clic sobre el texto con formato. */
function caretFromClick(e: MouseEvent): number | null {
  const range = document.caretRangeFromPoint?.(e.clientX, e.clientY);
  const span = range?.startContainer.parentElement?.closest<HTMLElement>("[data-at]");
  return range && span ? Number(span.dataset.at) + range.startOffset : null;
}

/** Cuerpo de la nota: con formato al leer, texto simple al escribir. */
export function RichBody({ ref, className, value, notes, noteId, onChange, onBlur, onOpenNote }: Props) {
  const [editing, setEditing] = useState(false);
  /** Título buscado tras escribir `[[`; `null` si no se está enlazando. */
  const [query, setQuery] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const area = useRef<HTMLTextAreaElement>(null);
  /** Qué hacer al aparecer el campo de texto. */
  const onReady = useRef<((el: HTMLTextAreaElement) => void) | null>(null);
  const formatted = useMemo(() => hasFormat(value), [value]);
  const tokens = useMemo(() => (formatted ? parse(value) : []), [formatted, value]);
  const reading = formatted && !editing;

  const matches = useMemo(() => {
    if (query === null) return [];
    const q = query.trim().toLowerCase();
    return notes.filter((n) => n.id !== noteId && n.text.trim() && noteTitle(n).toLowerCase().includes(q)).slice(0, PICKER_LIMIT);
  }, [query, notes, noteId]);

  // El cuerpo crece con el texto, como un documento.
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
    onReady.current?.(el);
    onReady.current = null;
  }, [value, reading]);

  const edit = (then: (el: HTMLTextAreaElement) => void) => {
    if (area.current) return then(area.current);
    onReady.current = then;
    setEditing(true);
  };

  const focusAt = (at: number | null) =>
    edit((el) => {
      el.focus({ preventScroll: true });
      const p = at ?? el.value.length;
      el.setSelectionRange(p, p);
    });

  /** Reemplaza un tramo como si se escribiera, para que Ctrl+Z lo deshaga. */
  const type = (el: HTMLTextAreaElement, from: number, to: number, text: string) => {
    el.focus();
    el.setSelectionRange(from, to);
    document.execCommand("insertText", false, text);
  };

  const wrap = (mark: string) =>
    edit((el) => {
      const { selectionStart: a, selectionEnd: b, value: v } = el;
      const inside = v.slice(a, b);
      const n = mark.length;
      if (v.slice(a - n, a) === mark && v.slice(b, b + n) === mark) {
        type(el, a - n, b + n, inside);
        el.setSelectionRange(a - n, b - n);
      } else {
        type(el, a, b, mark + inside + mark);
        el.setSelectionRange(a + n, b + n);
      }
    });

  const link = () =>
    edit((el) => {
      type(el, el.selectionStart, el.selectionEnd, "[[");
      setQuery("");
      setActive(0);
    });

  useImperativeHandle(ref, () => ({ focus: () => focusAt(null), bold: () => wrap("**"), link }));

  const watch = (el: HTMLTextAreaElement) => {
    const q = el.selectionStart === el.selectionEnd ? linkQuery(el.value, el.selectionStart) : null;
    if (q !== query) setActive(0);
    setQuery(q);
  };

  const pick = (n: Note) => {
    const el = area.current;
    if (!el || query === null) return;
    const caret = el.selectionStart;
    type(el, caret - query.length - 2, caret, `${linkTo(n.id, noteTitle(n))} `);
    setQuery(null);
  };

  const view = reading && (
    <div
      className={`${className} rich`}
      tabIndex={0}
      role="textbox"
      aria-multiline
      aria-label="Texto de la nota. Enter para editarlo"
      onKeyDown={(e) => {
        if (e.key === "Enter" && e.target === e.currentTarget) {
          e.preventDefault();
          focusAt(null);
        }
      }}
      onClick={(e) => {
        // Seleccionar texto para copiarlo no abre la edición.
        if (window.getSelection()?.isCollapsed !== false) focusAt(caretFromClick(e));
      }}
    >
      {tokens.map((t) => {
        const cls = [t.bold && "b", t.italic && "i"].filter(Boolean).join(" ") || undefined;
        if (t.url)
          return (
            <a
              key={t.at}
              className={cls}
              href={t.url}
              title={`Abrir ${t.url} en el navegador`}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                void openUrl(t.url!).catch(() => {});
              }}
            >
              {t.text}
            </a>
          );
        if (t.note) {
          const target = findLinked(t.note, notes, noteTitle);
          return target ? (
            <a
              key={t.at}
              className={`nlink c-${target.color}${cls ? ` ${cls}` : ""}`}
              href="#"
              title="Abrir esta nota"
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                onOpenNote(target.id);
              }}
            >
              {noteTitle(target)}
            </a>
          ) : (
            <span key={t.at} className="nlink gone" title="Esa nota ya no está">
              {t.text}
            </span>
          );
        }
        return (
          <span key={t.at} className={cls} data-at={t.at}>
            {t.text}
          </span>
        );
      })}
    </div>
  );

  return (
    <div className="body-edit">
      {view || (
      <textarea
        ref={area}
        className={className}
        value={value}
        placeholder="Escribe aquí…"
        onChange={(e) => {
          onChange(e.target.value);
          watch(e.target);
        }}
        onSelect={(e) => query !== null && watch(e.currentTarget)}
        onFocus={() => setEditing(true)}
        onBlur={() => {
          setEditing(false);
          setQuery(null);
          onBlur?.();
        }}
        onKeyDown={(e) => {
          if (matches.length > 0) {
            const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
            if (step) {
              e.preventDefault();
              setActive((active + step + matches.length) % matches.length);
              return;
            }
            if (e.key === "Enter" || e.key === "Tab") {
              e.preventDefault();
              pick(matches[active]);
              return;
            }
          }
          if (e.key === "Escape" && query !== null) {
            // Cierra la lista sin salir de la nota.
            e.stopPropagation();
            setQuery(null);
          } else if (e.ctrlKey && !e.altKey && !e.shiftKey && (e.key === "b" || e.key === "i")) {
            e.preventDefault();
            e.stopPropagation();
            wrap(e.key === "b" ? "**" : "*");
          }
        }}
      />
      )}
      {query !== null && (
        <ul className="link-pick" role="listbox" aria-label="Enlazar una nota">
          {matches.length === 0 && <li className="none">Ninguna nota con ese título.</li>}
          {matches.map((n, i) => (
            <li key={n.id} role="option" aria-selected={i === active}>
              <button
                className={`c-${n.color}${i === active ? " on" : ""}`}
                // Sin esto, el campo pierde el foco antes de poder escribir el enlace.
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(n)}
              >
                {noteTitle(n)}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
