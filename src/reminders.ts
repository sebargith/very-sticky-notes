import { addDays, dateOf, keyOf, occursOn, type Dated } from "./dates";

/** Lo mínimo de una nota para avisar de ella. */
export interface Remindable extends Dated {
  id: string;
  checklist: { done: boolean }[];
}

export interface ReminderItem {
  noteId: string;
  /** Instante del aviso en milisegundos (UTC). */
  at: number;
  title: string;
  body: string;
}

/** Días hacia adelante que se programan; la app los recalcula al abrirse y cada hora. */
export const REMINDER_DAYS = 60;
export const REMINDER_LIMIT = 64;

/** Una nota sin repetición cuya lista ya está completa no necesita aviso. */
const finished = (n: Remindable) => !n.repeat && n.checklist.length > 0 && n.checklist.every((i) => i.done);

/** Instante local de un día `AAAA-MM-DD` a la hora `HH:MM`. */
export function instantOf(day: string, time: string): number {
  const d = dateOf(day);
  const [h, m] = time.split(":").map(Number);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, m).getTime();
}

/** Próximos avisos: cada vez que cae una nota con hora, desde ahora y en orden. */
export function upcomingReminders<T extends Remindable>(
  notes: T[],
  now: number,
  describe: (n: T) => { title: string; body: string },
  days = REMINDER_DAYS,
  limit = REMINDER_LIMIT,
): ReminderItem[] {
  const timed = notes.filter((n) => n.date && n.time && !finished(n));
  const out: ReminderItem[] = [];
  const first = keyOf(new Date(now));
  for (let i = 0, day = first; i <= days && out.length < limit; i++, day = addDays(day, 1)) {
    const today = timed
      .filter((n) => occursOn(n, day))
      .map((n) => ({ n, at: instantOf(day, n.time!) }))
      .filter((x) => x.at > now)
      .sort((a, b) => a.at - b.at);
    for (const { n, at } of today) {
      if (out.length >= limit) break;
      out.push({ noteId: n.id, at, ...describe(n) });
    }
  }
  return out;
}