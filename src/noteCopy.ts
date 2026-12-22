import type { ChecklistItem, Color, ImageRef } from "./api";
import type { Repeat } from "./dates";

interface Source {
  sectionId: string | null;
  text: string;
  color: Color;
  checklist: ChecklistItem[];
  time: string | null;
  images: ImageRef[];
}

/**
 * Lo que lleva la copia de una nota pegada en otro día: mismo texto, imágenes, color, sección y hora,
 * con la lista sin marcar (es otro día) y sin repetición (la copia es para ese día; la serie
 * original sigue repitiéndose). No sale fijada.
 */
export function copyForDay(source: Source, date: string, newId: () => string = () => crypto.randomUUID()) {
  return {
    sectionId: source.sectionId,
    text: source.text,
    color: source.color,
    pinned: false,
    checklist: source.checklist.map((i) => ({ id: newId(), text: i.text, done: false })),
    date,
    time: source.time,
    repeat: null as Repeat | null,
    images: source.images,
  };
}
