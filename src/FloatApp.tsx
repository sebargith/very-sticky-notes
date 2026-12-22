import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useState } from "react";
import { api, type Note } from "./api";
import { todayKey, whenLabel } from "./dates";
import { EdgeEditor } from "./EdgeEditor";
import { Icon } from "./icons";
import { useSettings } from "./settings";
import { onChanged, type Origin } from "./sync";

/** Una nota suelta en el escritorio, en su propia ventana y siempre a la vista. */
export function FloatApp({ id }: { id: string }) {
  const [notes, setNotes] = useState<Note[] | null>(null);
  const origin: Origin = `nota-${id}`;
  useSettings(); // aplica el tema

  const close = useCallback(() => void invoke("float_close").catch(() => {}), []);

  const load = useCallback(async () => {
    try {
      const all = await api.listNotes({ kind: "all" }, "");
      setNotes(all);
      // Si la nota se borró o se mandó a la papelera, su ventana ya no tiene sentido.
      if (!all.some((n) => n.id === id)) close();
    } catch {
      // Se reintenta con el próximo cambio.
    }
  }, [id, close]);

  useEffect(() => {
    void load();
    return onChanged(origin, () => void load());
  }, [load, origin]);

  const note = notes?.find((n) => n.id === id);
  if (!note || !notes) return null;
  const openBig = (noteId: string) => void invoke("show_main", { noteId }).catch(() => {});

  return (
    <div className={`edge-root float-root c-${note.color}`}>
      <EdgeEditor
        note={note}
        notes={notes}
        sections={[]}
        origin={origin}
        autoFocus={false}
        bare
        onSaved={(n) => setNotes((ns) => ns && ns.map((x) => (x.id === n.id ? n : x)))}
        onTrashed={close}
        onOpenNote={openBig}
        bar={({ note: draft, flush }) => (
          <div className="fbar" data-tauri-drag-region>
            <span className="when">{whenLabel(draft, todayKey())}</span>
            <button onClick={() => void flush().then(() => openBig(id))} title="Abrir en la ventana grande" aria-label="Abrir en la ventana grande">
              {Icon.open}
            </button>
            <button onClick={() => void flush().then(close)} title="Guardar de vuelta (la nota no se borra)" aria-label="Guardar de vuelta">
              {Icon.close}
            </button>
          </div>
        )}
      />
    </div>
  );
}
