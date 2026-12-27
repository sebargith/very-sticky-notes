import { useCallback, useEffect, useRef, useState } from "react";
import { api, joinText, splitText, type ChecklistItem, type Note } from "./api";
import { importImage } from "./images";
import { holdUpdate } from "./desktopUpdate";

const SAVE_DELAY_MS = 400;

/** Borrador de una nota con guardado automático. Lo usan los tres editores. */
export function useDraft(note: Note, onSaved: (n: Note) => void, onError: (e: unknown) => void) {
  const [draft, setDraft] = useState(note);
  const draftRef = useRef(note);
  const dirty = useRef(false);
  const releaseDraft = useRef<(() => void) | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const [focusItem, setFocusItem] = useState<string | null>(null);
  const callbacks = useRef({ onSaved, onError });
  callbacks.current = { onSaved, onError };
  const [title, body] = splitText(draft.text);

  const flush = useCallback(async () => {
    window.clearTimeout(timer.current);
    if (!dirty.current) return;
    dirty.current = false;
    const done = holdUpdate();
    try {
      callbacks.current.onSaved(await api.saveNote(draftRef.current));
      if (!dirty.current) {
        releaseDraft.current?.();
        releaseDraft.current = null;
      }
    } catch (e) {
      dirty.current = true;
      callbacks.current.onError(e);
    } finally {
      done();
    }
  }, []);

  useEffect(() => () => void flush(), [flush]);

  // Si la otra ventana cambió esta nota y aquí no hay cambios pendientes, se adopta la versión nueva.
  useEffect(() => {
    if (dirty.current || note.updatedAt === draftRef.current.updatedAt) return;
    draftRef.current = note;
    setDraft(note);
  }, [note]);

  const change = (patch: Partial<Note>, now = false) => {
    const next = { ...draftRef.current, ...patch };
    draftRef.current = next;
    setDraft(next);
    dirty.current = true;
    releaseDraft.current ??= holdUpdate();
    window.clearTimeout(timer.current);
    if (now) void flush();
    else timer.current = window.setTimeout(() => void flush(), SAVE_DELAY_MS);
  };

  const setItems = (checklist: ChecklistItem[]) => change({ checklist });

  return {
    draft,
    title,
    body,
    change,
    flush,
    setTitle: (t: string) => change({ text: joinText(t.replace(/\n/g, " "), splitText(draftRef.current.text)[1]) }),
    setBody: (b: string) => change({ text: joinText(splitText(draftRef.current.text)[0], b) }),
    focusItem,
    addItem: () => {
      const item = { id: crypto.randomUUID(), text: "", done: false };
      setFocusItem(item.id);
      setItems([...draftRef.current.checklist, item]);
    },
    updateItem: (id: string, patch: Partial<ChecklistItem>) =>
      setItems(draftRef.current.checklist.map((i) => (i.id === id ? { ...i, ...patch } : i))),
    removeItem: (id: string) => setItems(draftRef.current.checklist.filter((i) => i.id !== id)),
    addImages: async (files: File[]) => {
      const done = holdUpdate();
      try {
        for (const file of files) {
          const image = await importImage(file);
          const { images } = draftRef.current;
          if (!images.some((i) => i.id === image.id)) change({ images: [...images, image] });
        }
        await flush();
      } catch (e) {
        callbacks.current.onError(e instanceof Error ? e.message : e);
      } finally {
        done();
      }
    },
  };
}
