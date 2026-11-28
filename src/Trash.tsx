import { useState } from "react";
import { api, noteTitle, type Note } from "./api";

interface Props {
  notes: Note[];
  onChanged: () => Promise<void>;
  onError: (e: unknown) => void;
}

export function Trash({ notes, onChanged, onError }: Props) {
  const [confirmId, setConfirmId] = useState<string | null>(null);

  const run = (fn: () => Promise<void>) => async () => {
    try {
      await fn();
      await onChanged();
    } catch (e) {
      onError(e);
    }
  };

  return (
    <div className="trash-view">
      <p className="hint">Las notas de la papelera se borran solas a los 30 días.</p>
      {notes.length === 0 ? (
        <p className="empty">La papelera está vacía.</p>
      ) : (
        <div className="trash-grid">
          {notes.map((n) => (
            <div key={n.id} className={`card hs c-${n.color}`}>
              <div className="in leaf">
                {noteTitle(n)}
                <div className="acts">
                  <button className="cs" onClick={run(() => api.restoreNote(n.id))}>
                    Restaurar
                  </button>
                  {confirmId === n.id ? (
                    <button className="cs danger" onClick={run(() => api.deleteNoteForever(n.id))}>
                      ¿Para siempre?
                    </button>
                  ) : (
                    <button className="cs" onClick={() => setConfirmId(n.id)}>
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
