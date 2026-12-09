/**
 * Fechas del calendario. Los días se guardan como texto `AAAA-MM-DD` en la hora local:
 * una nota "del 24" es del 24 en cualquier zona horaria, sin conversiones.
 */

export type Repeat = "weekly" | "monthly" | "yearly";

export const REPEAT_NAMES: Record<Repeat, string> = {
  weekly: "Cada semana",
  monthly: "Cada mes",
  yearly: "Cada año",
};

/** Lo mínimo de una nota que necesita el calendario. */
export interface Dated {
  date: string | null;
  time: string | null;
  repeat: Repeat | null;
}

const pad = (n: number) => String(n).padStart(2, "0");

export const keyOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export const todayKey = () => keyOf(new Date());

/** Fecha local a mediodía, para que los cambios de horario nunca muevan el día. */
export function dateOf(key: string): Date {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y, m - 1, d, 12);
}

export function addDays(key: string, days: number): string {
  const d = dateOf(key);
  d.setDate(d.getDate() + days);
  return keyOf(d);
}

const daysInMonth = (y: number, m0: number) => new Date(y, m0 + 1, 0).getDate();

/** ¿La nota cae en ese día? Con repetición, cuenta desde su fecha en adelante. */
export function occursOn(n: Dated, key: string): boolean {
  if (!n.date) return false;
  if (n.date === key) return true;
  if (!n.repeat || key < n.date) return false;
  const a = dateOf(n.date);
  const b = dateOf(key);
  switch (n.repeat) {
    case "weekly":
      return a.getDay() === b.getDay();
    case "monthly":
      // El 31 cae el último día en los meses más cortos.
      return b.getDate() === Math.min(a.getDate(), daysInMonth(b.getFullYear(), b.getMonth()));
    case "yearly":
      if (a.getMonth() !== b.getMonth()) return false;
      return b.getDate() === Math.min(a.getDate(), daysInMonth(b.getFullYear(), b.getMonth()));
  }
}

/** Próximo día (desde `from`, incluido) en que cae la nota, o `null`. */
export function nextOccurrence(n: Dated, from: string): string | null {
  if (!n.date) return null;
  if (n.date >= from) return n.date;
  if (!n.repeat) return null;
  // Un año de días basta para cualquier repetición.
  for (let i = 0, k = from; i < 370; i++, k = addDays(k, 1)) if (occursOn(n, k)) return k;
  return null;
}

/** Ordena por hora (las de todo el día primero). */
export const byTime = (a: Dated, b: Dated) => (a.time ?? "").localeCompare(b.time ?? "");

/** Las 6 semanas (lunes a domingo) que muestran un mes completo. */
export function monthGrid(year: number, month0: number): string[] {
  const first = new Date(year, month0, 1, 12);
  const offset = (first.getDay() + 6) % 7; // lunes = 0
  const start = keyOf(new Date(year, month0, 1 - offset, 12));
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}

/** Notas de cada día dentro de los días dados, ordenadas por hora. */
export function notesByDay<T extends Dated>(notes: T[], days: string[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const k of days) {
    const list = notes.filter((n) => occursOn(n, k)).sort(byTime);
    if (list.length) out.set(k, list);
  }
  return out;
}

/** Próximas notas con fecha: la siguiente vez que cae cada una, en orden. */
export function agenda<T extends Dated>(notes: T[], from: string, limit = Infinity): { day: string; note: T }[] {
  return notes
    .map((note) => ({ day: nextOccurrence(note, from), note }))
    .filter((x): x is { day: string; note: T } => x.day !== null)
    .sort((a, b) => a.day.localeCompare(b.day) || byTime(a.note, b.note))
    .slice(0, limit);
}

const weekdayFmt = new Intl.DateTimeFormat("es", { weekday: "short" });
const shortFmt = new Intl.DateTimeFormat("es", { day: "numeric", month: "short" });
const longFmt = new Intl.DateTimeFormat("es", { weekday: "long", day: "numeric", month: "long" });
const yearFmt = new Intl.DateTimeFormat("es", { day: "numeric", month: "short", year: "numeric" });

/** "Hoy", "Mañana", "Ayer", "vie 12 dic" o "12 dic 2027" si es de otro año. */
export function dayLabel(key: string, today = todayKey()): string {
  if (key === today) return "Hoy";
  if (key === addDays(today, 1)) return "Mañana";
  if (key === addDays(today, -1)) return "Ayer";
  const d = dateOf(key);
  if (d.getFullYear() !== dateOf(today).getFullYear()) return yearFmt.format(d);
  return `${weekdayFmt.format(d).replace(".", "")} ${shortFmt.format(d).replace(".", "")}`;
}

/** "martes 8 de diciembre". */
export const longDay = (key: string) => longFmt.format(dateOf(key));

/** "Hoy · 09:30" o "vie 12 dic", para las fichas. */
export function whenLabel(n: Dated, today = todayKey()): string | null {
  const day = nextOccurrence(n, today) ?? n.date;
  if (!day) return null;
  return n.time ? `${dayLabel(day, today)} · ${n.time}` : dayLabel(day, today);
}

export const MONTHS = [
  "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
  "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre",
];

export const WEEKDAYS = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
