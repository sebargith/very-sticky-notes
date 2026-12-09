import { addDays, dateOf, type Dated } from "./dates";

/** Lo mínimo de una nota para exportarla al calendario. */
export interface Exportable extends Dated {
  id: string;
}

export interface ExportMark {
  date: string;
  label: string;
}

/** Escapa texto según RFC 5545 (barra, punto y coma, coma y saltos de línea). */
export const escapeText = (s: string) =>
  s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

/** Corta las líneas a 75 bytes como pide el formato, sin partir letras. */
export function fold(line: string): string {
  const enc = new TextEncoder();
  const parts: string[] = [];
  let cur = "";
  let bytes = 0;
  for (const ch of line) {
    const n = enc.encode(ch).length;
    const max = parts.length === 0 ? 75 : 74; // las siguientes empiezan con un espacio
    if (bytes + n > max) {
      parts.push(cur);
      cur = "";
      bytes = 0;
    }
    cur += ch;
    bytes += n;
  }
  parts.push(cur);
  return parts.join("\r\n ");
}

const compact = (day: string) => day.replace(/-/g, "");

const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

/** Regla de repetición equivalente a la de la app (el 31 cae el último día en meses cortos). */
export function rrule(n: Dated): string | null {
  if (!n.repeat || !n.date) return null;
  const d = dateOf(n.date);
  const day = d.getDate();
  const monthDay = day >= 29 ? `BYMONTHDAY=${day},-1;BYSETPOS=1` : `BYMONTHDAY=${day}`;
  switch (n.repeat) {
    case "weekly":
      return "FREQ=WEEKLY";
    case "monthly":
      return `FREQ=MONTHLY;${monthDay}`;
    case "yearly":
      return `FREQ=YEARLY;BYMONTH=${d.getMonth() + 1};${monthDay}`;
  }
}

/**
 * Archivo .ics con las notas con fecha y los días marcados. Las horas van sin zona
 * ("hora flotante"): las 9:00 son las 9:00 de donde se abra, igual que en la app.
 */
export function buildIcs<T extends Exportable>(
  notes: T[],
  marks: ExportMark[],
  describe: (n: T) => { title: string; body: string },
  now = Date.now(),
): string {
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Very Sticky Notes//Calendario//ES", "CALSCALE:GREGORIAN"];
  const dtstamp = `DTSTAMP:${stamp(now)}`;
  for (const n of notes) {
    if (!n.date) continue;
    const { title, body } = describe(n);
    lines.push("BEGIN:VEVENT", `UID:${n.id}@very-sticky-notes`, dtstamp);
    if (n.time) {
      lines.push(`DTSTART:${compact(n.date)}T${n.time.replace(":", "")}00`, "DURATION:PT30M");
    } else {
      lines.push(`DTSTART;VALUE=DATE:${compact(n.date)}`, `DTEND;VALUE=DATE:${compact(addDays(n.date, 1))}`);
    }
    const rule = rrule(n);
    if (rule) lines.push(`RRULE:${rule}`);
    lines.push(`SUMMARY:${escapeText(title)}`);
    if (body) lines.push(`DESCRIPTION:${escapeText(body)}`);
    lines.push("END:VEVENT");
  }
  for (const m of marks) {
    lines.push(
      "BEGIN:VEVENT",
      `UID:dia-${m.date}@very-sticky-notes`,
      dtstamp,
      `DTSTART;VALUE=DATE:${compact(m.date)}`,
      `DTEND;VALUE=DATE:${compact(addDays(m.date, 1))}`,
      `SUMMARY:${escapeText(m.label || "Día marcado")}`,
      "TRANSP:TRANSPARENT",
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}