import { invoke } from "@tauri-apps/api/core";
import type { Repeat } from "./dates";
import { plain } from "./richText";

export const COLORS = ["yellow", "pink", "blue", "green", "orange", "purple"] as const;
export type Color = (typeof COLORS)[number];

export const COLOR_NAMES: Record<Color, string> = {
  yellow: "Mostaza",
  pink: "Rosa",
  blue: "Acero",
  green: "Salvia",
  orange: "Teja",
  purple: "Ciruela",
};

/** El texto de una nota se muestra como título (primera línea) y cuerpo (el resto). */
export function splitText(text: string): [string, string] {
  const i = text.indexOf("\n");
  return i < 0 ? [text, ""] : [text.slice(0, i), text.slice(i + 1)];
}

export function joinText(title: string, body: string): string {
  return body ? `${title}\n${body}` : title;
}

export function noteTitle(n: Note): string {
  return plain(splitText(n.text)[0]).trim() || "Nota sin título";
}

/** Mismo orden que el núcleo: fijadas primero y luego las más nuevas. */
export function sortNotes(notes: Note[]): Note[] {
  return [...notes].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.createdAt - a.createdAt);
}

export function matchesQuery(n: Note, q: string): boolean {
  if (!q) return true;
  const needle = q.toLowerCase();
  return (
    n.text.toLowerCase().includes(needle) || n.checklist.some((i) => i.text.toLowerCase().includes(needle))
  );
}

export interface Section {
  id: string;
  name: string;
  position: number;
  createdAt: number;
  updatedAt: number;
}

export interface ChecklistItem {
  id: string;
  text: string;
  done: boolean;
}

/** Imagen de una nota: su contenido se pide aparte (`images.ts`). */
export interface ImageRef {
  id: string;
  w: number;
  h: number;
}

export interface Note {
  id: string;
  sectionId: string | null;
  text: string;
  color: Color;
  pinned: boolean;
  checklist: ChecklistItem[];
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null;
  /** Día del calendario, `AAAA-MM-DD`. */
  date: string | null;
  /** `HH:MM`, solo con fecha. */
  time: string | null;
  repeat: Repeat | null;
  images: ImageRef[];
}

/** Día marcado en el calendario. */
export interface DayMark {
  date: string;
  color: Color;
  label: string;
  updatedAt: number;
}

export type Scope =
  | { kind: "all" }
  | { kind: "unsectioned" }
  | { kind: "section"; id: string }
  | { kind: "trash" };

export const api = {
  listSections: () => invoke<Section[]>("list_sections"),
  createSection: (name: string) => invoke<Section>("create_section", { name }),
  renameSection: (id: string, name: string) => invoke<Section>("rename_section", { id, name }),
  deleteSection: (id: string) => invoke<void>("delete_section", { id }),

  listNotes: (scope: Scope, query: string) => invoke<Note[]>("list_notes", { scope, query }),
  createNote: (sectionId: string | null, color?: Color) =>
    invoke<Note>("create_note", { sectionId, color }),
  saveNote: (n: Note) =>
    invoke<Note>("save_note", {
      note: {
        id: n.id,
        sectionId: n.sectionId,
        text: n.text,
        color: n.color,
        pinned: n.pinned,
        checklist: n.checklist,
        date: n.date ?? null,
        time: n.date ? (n.time ?? null) : null,
        repeat: n.date ? (n.repeat ?? null) : null,
        images: n.images,
      },
    }),
  trashNote: (id: string) => invoke<void>("trash_note", { id }),
  restoreNote: (id: string) => invoke<void>("restore_note", { id }),
  deleteNoteForever: (id: string) => invoke<void>("delete_note_forever", { id }),

  listDayMarks: () => invoke<DayMark[]>("list_day_marks"),
  setDayMark: (date: string, color: Color, label: string) => invoke<DayMark>("set_day_mark", { date, color, label }),
  clearDayMark: (date: string) => invoke<void>("clear_day_mark", { date }),
};
