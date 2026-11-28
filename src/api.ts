import { invoke } from "@tauri-apps/api/core";

export const COLORS = ["yellow", "pink", "blue", "green", "orange", "purple"] as const;
export type Color = (typeof COLORS)[number];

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
      },
    }),
  trashNote: (id: string) => invoke<void>("trash_note", { id }),
  restoreNote: (id: string) => invoke<void>("restore_note", { id }),
  deleteNoteForever: (id: string) => invoke<void>("delete_note_forever", { id }),
};
