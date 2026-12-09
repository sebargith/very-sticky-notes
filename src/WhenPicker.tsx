import { useRef } from "react";
import type { Note } from "./api";
import { addDays, dayLabel, REPEAT_NAMES, todayKey, type Repeat } from "./dates";
import { Icon } from "./icons";

interface Props {
  note: Note;
  onChange: (patch: Partial<Note>) => void;
}

/** Fecha, hora y repetición de una nota. Sin fecha es solo un botón para ponérsela. */
export function WhenPicker({ note, onChange }: Props) {
  const pickRef = useRef<HTMLInputElement>(null);
  if (!note.date) {
    const today = todayKey();
    return (
      <span className="when empty">
        {Icon.calendar}
        <button onClick={() => onChange({ date: today })}>Hoy</button>
        <button onClick={() => onChange({ date: addDays(today, 1) })}>Mañana</button>
        <button
          onClick={() => {
            const el = pickRef.current;
            if (!el) return;
            try {
              el.showPicker();
            } catch {
              el.focus();
            }
          }}
        >
          Otra fecha…
        </button>
        <input
          ref={pickRef}
          className="pick"
          type="date"
          tabIndex={-1}
          aria-hidden
          value=""
          onChange={(e) => e.target.value && onChange({ date: e.target.value })}
        />
      </span>
    );
  }
  return (
    <span className="when" title={dayLabel(note.date)}>
      <input
        type="date"
        value={note.date}
        aria-label="Fecha"
        onChange={(e) => e.target.value && onChange({ date: e.target.value })}
      />
      <input
        type="time"
        value={note.time ?? ""}
        aria-label="Hora (opcional)"
        title="Hora (opcional)"
        onChange={(e) => onChange({ time: e.target.value || null })}
      />
      {note.time && (
        <span className="bell" title={`Aviso a las ${note.time} en el PC y el celular`} aria-label="Con aviso">
          {Icon.bell}
        </span>
      )}
      <label className="rep" title="Repetir">
        {Icon.repeat}
        <select
          value={note.repeat ?? ""}
          aria-label="Repetir"
          onChange={(e) => onChange({ repeat: (e.target.value || null) as Repeat | null })}
        >
          <option value="">No se repite</option>
          {(Object.keys(REPEAT_NAMES) as Repeat[]).map((r) => (
            <option key={r} value={r}>
              {REPEAT_NAMES[r]}
            </option>
          ))}
        </select>
      </label>
      <button
        className="clear"
        title="Quitar la fecha"
        aria-label="Quitar la fecha"
        onClick={() => onChange({ date: null, time: null, repeat: null })}
      >
        {Icon.close}
      </button>
    </span>
  );
}
