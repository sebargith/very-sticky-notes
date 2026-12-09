import type { Note } from "./api";
import { agenda, nextOccurrence, todayKey } from "./dates";

const RECENT_LIMIT = 20;

export const noteInCompactTab = (note: Note, tab: string, today = todayKey()) =>
  tab === "recent" || tab === "all" ? true :
    tab === "agenda" ? nextOccurrence(note, today) !== null :
      tab === "pinned" ? note.pinned :
        tab === "none" ? note.sectionId === null : note.sectionId === tab;

/** Misma selección y orden en el inicio móvil y el panel del PC. No modifica la lista original. */
export function notesForCompactTab(notes: Note[], tab: string, today = todayKey()): Note[] {
  if (tab === "recent")
    return [...notes].sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt).slice(0, RECENT_LIMIT);
  // Agenda: lo que viene, por la próxima vez que cae cada nota.
  if (tab === "agenda") return agenda(notes, today, RECENT_LIMIT).map((x) => x.note);
  return notes.filter((note) => noteInCompactTab(note, tab, today));
}