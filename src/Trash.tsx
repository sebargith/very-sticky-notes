import { useState, type CSSProperties } from "react";
import { api, noteTitle, type Note } from "./api";
import { Icon } from "./icons";
import { afterExit, EXIT_MS } from "./motion";

interface Props {
  notes: Note[];
  onChanged: () => Promise<void>;
  onError: (e: unknown) => void;
}

export function Trash({ notes, onChanged, onError }: Props) {
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [leaving, setLeaving] = useState<string | null>(null);

  /** La ficha se despega antes de restaurarse o borrarse. */
  const run = (id: string, fn: () => Promise<void>) => async () => {
    setLeaving(id);
    await afterExit(EXIT_MS.leave);
    try {
      await fn();
      await onChanged();
    } catch (e) {
      onError(e);
    } finally {
      setLeaving(null);
    }
  };

  return (
    <div className="trash-view">
      <p className="hint">Las notas de la papelera se borran solas a los 30 días.</p>
      {notes.length === 0 ? (
        <p className="empty">La papelera está vacía.</p>
      ) : (
        <div className="trash-grid">
          {notes.map((n, i) => (
            <div
              key={n.id}
              className={`card hs c-${n.color}${leaving === n.id ? " leaving" : ""}`}
              style={{ "--i": i } as CSSProperties}
            >
              <div className="in leaf">
                {noteTitle(n)}
                <div className="acts">
                  <button className="cs" onClick={run(n.id, () => api.restoreNote(n.id))}>
                    {Icon.restore}
                    Restaurar
                  </button>
                  {confirmId === n.id ? (
                    <button className="cs danger" onClick={run(n.id, () => api.deleteNoteForever(n.id))}>
                      {Icon.trash}
                      ¿Para siempre?
                    </button>
                  ) : (
                    <button className="cs" onClick={() => setConfirmId(n.id)}>
                      {Icon.close}
                      Borrar
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
