import type { Note } from "./api";

const RECENT_LIMIT = 20;

export const noteInCompactTab = (note: Note, tab: string) =>
  tab === "recent" || tab === "all" ? true :
    tab === "pinned" ? note.pinned :
      tab === "none" ? note.sectionId === null : note.sectionId === tab;

/** Misma selección y orden en el inicio móvil y el panel del PC. No modifica la lista original. */
export function notesForCompactTab(notes: Note[], tab: string): Note[] {
  return tab === "recent"
    ? [...notes].sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt).slice(0, RECENT_LIMIT)
    : notes.filter((note) => noteInCompactTab(note, tab));
}
