import { useMemo, useState, type CSSProperties } from "react";
import { COLOR_NAMES, COLORS, noteTitle, type Color, type DayMark, type Note, type Section } from "./api";
import {
  addDays,
  agenda,
  dateOf,
  dayLabel,
  longDay,
  monthGrid,
  MONTHS,
  notesByDay,
  REPEAT_NAMES,
  todayKey,
  WEEKDAYS,
} from "./dates";
import { Icon } from "./icons";

interface Props {
  /** Día elegido; vive en la app para no perderlo al ir a una nota y volver. */
  day: string;
  onDay: (day: string) => void;
  notes: Note[];
  sections: Section[];
  marks: DayMark[];
  onOpenNote: (id: string) => void;
  /** Crea una nota para ese día. Sin texto, la abre para escribirla. */
  onCreate: (date: string, text: string) => Promise<boolean>;
  onMove: (id: string, date: string) => void;
  onMark: (date: string, color: Color | null, label: string) => Promise<void>;
  /** Exporta el calendario a un archivo .ics (solo en el PC). Devuelve dónde quedó. */
  onExport?: () => Promise<string | null>;
}

/** Cuántas notas caben en una casilla del mes antes de resumir con "+N". */
const PER_CELL = 3;
const UPCOMING = 8;

/** Notas con fecha atrasadas: su día ya pasó y su lista tiene ítems sin marcar. */
const isOverdue = (n: Note, today: string) =>
  !!n.date && !n.repeat && n.date < today && n.checklist.some((i) => !i.done);

/** Calendario mensual: notas por día, días marcados y lo que viene. */
export function Calendar({ day: selected, onDay: setSelected, notes, sections, marks, onOpenNote, onCreate, onMove, onMark, onExport }: Props) {
  const today = todayKey();
  const [month, setMonth] = useState(() => {
    const d = dateOf(selected);
    return { y: d.getFullYear(), m: d.getMonth() };
  });
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [exported, setExported] = useState<string | null>(null);
  /** Hacia dónde se movió el mes, para deslizar la cuadrícula desde ese lado. */
  const [dir, setDir] = useState<"next" | "prev" | "">("");

  const exportIcs = async () => {
    const path = await onExport?.();
    if (!path) return;
    setExported("Guardado en Descargas");
    window.setTimeout(() => setExported(null), 5000);
  };

  const days = useMemo(() => monthGrid(month.y, month.m), [month]);
  const dated = useMemo(() => notes.filter((n) => n.date), [notes]);
  const byDay = useMemo(() => notesByDay(dated, days), [dated, days]);
  const markOf = useMemo(() => new Map(marks.map((m) => [m.date, m])), [marks]);
  const selectedNotes = useMemo(() => notesByDay(dated, [selected]).get(selected) ?? [], [dated, selected]);
  const upcoming = useMemo(
    () => agenda(dated, addDays(today, 1), UPCOMING),
    [dated, today],
  );
  const overdue = useMemo(() => dated.filter((n) => isOverdue(n, today)), [dated, today]);
  const mark = markOf.get(selected);
  const [label, setLabel] = useState(mark?.label ?? "");
  const labelKey = `${selected}|${mark?.label ?? ""}`;
  const [labelFor, setLabelFor] = useState(labelKey);
  // Al cambiar de día (o si la marca cambia en otro dispositivo), la etiqueta se recarga.
  if (labelFor !== labelKey) {
    setLabelFor(labelKey);
    setLabel(mark?.label ?? "");
  }

  const sectionName = (id: string | null) => sections.find((s) => s.id === id)?.name ?? "Suelta";
  const monthKey = `${month.y}-${String(month.m + 1).padStart(2, "0")}`;

  const go = (delta: number) => {
    setDir(delta > 0 ? "next" : "prev");
    setMonth(({ y, m }) => {
      const d = new Date(y, m + delta, 1);
      return { y: d.getFullYear(), m: d.getMonth() };
    });
  };

  const pick = (key: string) => {
    setSelected(key);
    if (!key.startsWith(monthKey)) {
      setDir(key < monthKey ? "prev" : "next");
      const d = dateOf(key);
      setMonth({ y: d.getFullYear(), m: d.getMonth() });
    }
  };

  const goToday = () => pick(today);

  const create = async () => {
    if (busy) return;
    setBusy(true);
    try {
      if (await onCreate(selected, text.trim())) setText("");
    } finally {
      setBusy(false);
    }
  };

  const saveLabel = () => {
    const v = label.trim();
    if (v === (mark?.label ?? "")) return;
    // Escribir una etiqueta en un día sin marca lo marca con el primer color.
    if (mark || v) void onMark(selected, mark?.color ?? COLORS[0], v);
  };

  const noteRow = (n: Note, day?: string, i = 0) => {
    const done = n.checklist.filter((i) => i.done).length;
    return (
      <button
        key={n.id + (day ?? "")}
        className={`cal-note c-${n.color}`}
        style={{ "--i": i } as CSSProperties}
        onClick={() => onOpenNote(n.id)}
      >
        <span className="t">{day ? dayLabel(day, today) : (n.time ?? "Todo el día")}</span>
        <span className="b">
          <b>{noteTitle(n)}</b>
          <small>
            {day && n.time && `${n.time} · `}
            {sectionName(n.sectionId)}
            {n.checklist.length > 0 && ` · ${done}/${n.checklist.length}`}
            {n.repeat && ` · ${REPEAT_NAMES[n.repeat].toLowerCase()}`}
          </small>
        </span>
        {n.time && <span title="Con aviso">{Icon.bell}</span>}
        {n.repeat && <span title={REPEAT_NAMES[n.repeat]}>{Icon.repeat}</span>}
      </button>
    );
  };

  return (
    <section className="cal">
      <div className="cal-main">
        <header className="cal-head">
          <h2 key={monthKey}>
            {MONTHS[month.m]} <span>{month.y}</span>
          </h2>
          <span className="sp" />
          {exported && <span className="cal-saved" role="status">{exported}</span>}
          {onExport && (
            <button
              className="cal-export"
              onClick={() => void exportIcs()}
              title="Guardar las notas con fecha y los días marcados en un archivo .ics, para abrirlo en otra app de calendario"
            >
              {Icon.download}
              <span>Exportar .ics</span>
            </button>
          )}
          <button className="cal-today" onClick={goToday} disabled={selected === today && today.startsWith(monthKey)}>
            Hoy
          </button>
          <button className="cal-arrow" onClick={() => go(-1)} title="Mes anterior" aria-label="Mes anterior">
            {Icon.chevron("left")}
          </button>
          <button className="cal-arrow" onClick={() => go(1)} title="Mes siguiente" aria-label="Mes siguiente">
            {Icon.chevron("right")}
          </button>
        </header>

        <div className="cal-week">
          {WEEKDAYS.map((d) => (
            <span key={d}>{d}</span>
          ))}
        </div>

        <div className={`cal-grid${dir ? ` ${dir}` : ""}`} key={monthKey}>
          {days.map((key) => {
            const list = byDay.get(key) ?? [];
            const m = markOf.get(key);
            const cls = [
              "cal-day",
              key.startsWith(monthKey) ? "" : "out",
              key === today ? "today" : "",
              key === selected ? "sel" : "",
              key < today ? "past" : "",
              m ? `marked c-${m.color}` : "",
              dragOver === key ? "drop" : "",
            ].filter(Boolean).join(" ");
            return (
              <div
                key={key}
                className={cls}
                role="button"
                tabIndex={0}
                aria-label={`${longDay(key)}${list.length ? `, ${list.length} ${list.length === 1 ? "nota" : "notas"}` : ""}${m ? `, marcado${m.label ? `: ${m.label}` : ""}` : ""}`}
                onClick={() => pick(key)}
                onDoubleClick={() => {
                  pick(key);
                  void onCreate(key, "");
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    pick(key);
                  }
                }}
                onDragOver={(e) => {
                  if (!e.dataTransfer.types.includes("text/x-note")) return;
                  e.preventDefault();
                  setDragOver(key);
                }}
                onDragLeave={() => setDragOver((d) => (d === key ? null : d))}
                onDrop={(e) => {
                  const id = e.dataTransfer.getData("text/x-note");
                  setDragOver(null);
                  if (id) {
                    e.preventDefault();
                    onMove(id, key);
                    pick(key);
                  }
                }}
              >
                <span className="n">{Number(key.slice(8))}</span>
                {m?.label && <span className="lbl">{m.label}</span>}
                <span className="evs">
                  {list.slice(0, PER_CELL).map((n) => (
                    <span
                      key={n.id}
                      className={`ev c-${n.color}${dragging === n.id ? " dragging" : ""}`}
                      draggable
                      title={`${noteTitle(n)} · arrastra para cambiar el día`}
                      onDragStart={(e) => {
                        e.dataTransfer.setData("text/x-note", n.id);
                        e.dataTransfer.effectAllowed = "move";
                        setDragging(n.id);
                      }}
                      onDragEnd={() => setDragging(null)}
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenNote(n.id);
                      }}
                    >
                      {n.time && <i>{n.time}</i>}
                      {noteTitle(n)}
                    </span>
                  ))}
                  {list.length > PER_CELL && <span className="more">+{list.length - PER_CELL}</span>}
                </span>
                {list.length > 0 && (
                  <span className="dots" aria-hidden>
                    {list.slice(0, 4).map((n) => (
                      <i key={n.id} className={`c-${n.color}`} />
                    ))}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <aside className="cal-side">
        <div className="cal-dayhead" key={`head-${selected}`}>
          <h3>{longDay(selected)}</h3>
          <small>{dayLabel(selected, today)}</small>
        </div>

        <div className="cal-mark">
          <span className="swatches" role="radiogroup" aria-label="Marcar el día">
            {COLORS.map((c) => (
              <button
                key={c}
                role="radio"
                aria-checked={mark?.color === c}
                className={`swatch c-${c}${mark?.color === c ? " on" : ""}`}
                title={`Marcar en ${COLOR_NAMES[c].toLowerCase()}`}
                onClick={() => void onMark(selected, c, label.trim())}
              />
            ))}
          </span>
          <input
            value={label}
            placeholder={mark ? "Etiqueta del día" : "Marcar el día: feriado, viaje…"}
            maxLength={60}
            onChange={(e) => setLabel(e.target.value)}
            onBlur={saveLabel}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
          />
          {mark && (
            <button
              className="unmark"
              title="Quitar la marca"
              aria-label="Quitar la marca"
              onClick={() => {
                setLabel("");
                void onMark(selected, null, "");
              }}
            >
              {Icon.close}
            </button>
          )}
        </div>

        <div className="cal-list" key={`list-${selected}`}>
          {selectedNotes.length === 0 && <p className="none">Nada para este día.</p>}
          {selectedNotes.map((n, i) => noteRow(n, undefined, i))}
        </div>

        <form
          className="cal-cap"
          onSubmit={(e) => {
            e.preventDefault();
            void create();
          }}
        >
          <input
            value={text}
            disabled={busy}
            placeholder={`Anotar para ${dayLabel(selected, today).toLowerCase()}…`}
            onChange={(e) => setText(e.target.value)}
          />
          <button type="submit" disabled={busy} title={text.trim() ? "Guardar la nota" : "Nota nueva para este día"}>
            {Icon.plus}
          </button>
        </form>

        {overdue.length > 0 && (
          <div className="cal-sec">
            <h4>Atrasadas</h4>
            {overdue.map((n, i) => noteRow(n, n.date!, i))}
          </div>
        )}

        <div className="cal-sec">
          <h4>Próximamente</h4>
          {upcoming.length === 0 && <p className="none">Sin fechas por delante.</p>}
          {upcoming.map(({ day, note }, i) => noteRow(note, day, i))}
        </div>
      </aside>
    </section>
  );
}
