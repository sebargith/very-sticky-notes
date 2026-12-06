import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { onEvent } from "./sync";

interface Status {
  role: "pc" | "phone";
  paired: boolean;
  peerName: string | null;
  lastSyncMs: number | null;
  state: "idle" | "syncing" | "ok" | "offline" | "error";
  error: string | null;
  pairingAvailable?: boolean;
}

function ago(ms: number | null, now: number): string {
  if (!ms) return "todavía no";
  const s = Math.max(0, Math.round((now - ms) / 1000));
  if (s < 60) return `hace ${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `hace ${m} min`;
  return `hace ${Math.round(m / 60)} h`;
}

/** Estado de la sincronización y vinculación, al pie de la barra lateral. */
export function SyncPanel() {
  const [status, setStatus] = useState<Status | null>(null);
  const [now, setNow] = useState(Date.now());
  const [pairing, setPairing] = useState<{ code: string; expiresMs: number } | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [relink, setRelink] = useState(false);

  useEffect(() => {
    invoke<Status>("sync_status").then(setStatus, () => {});
    const offStatus = onEvent<Status>("sync-status", setStatus);
    const offPair = onEvent("pair-done", () => {
      setPairing(null);
      setMessage("Celular vinculado.");
    });
    const t = window.setInterval(() => setNow(Date.now()), 5000);
    return () => {
      offStatus();
      offPair();
      window.clearInterval(t);
    };
  }, []);

  if (!status) return null;

  const peer = status.peerName ?? (status.role === "pc" ? "Celular" : "PC");
  const line =
    status.state === "syncing"
      ? "Sincronizando…"
      : status.state === "offline"
        ? `${peer}: sin conexión · última ${ago(status.lastSyncMs, now)}`
        : status.state === "error"
          ? `${peer}: no se pudo sincronizar`
          : status.lastSyncMs
            ? `${peer}: sincronizado ${ago(status.lastSyncMs, now)}`
            : `${peer}: esperando sincronización`;

  if (status.role === "pc") {
    const left = pairing ? Math.max(0, Math.round((pairing.expiresMs - now) / 1000)) : 0;
    return (
      <div className="syncp">
        {status.paired && <div className={`sync-line ${status.state}`}>{line}</div>}
        {status.error && <div className="muted" role="alert">{status.error}</div>}
        {pairing && left > 0 ? (
          <div className="pair-box leaf">
            <span>En el celular, abre ☰ → «Vincular con mi PC» y escribe:</span>
            <b className="pair-code">{pairing.code.slice(0, 3)} {pairing.code.slice(3)}</b>
            <span className="muted">Caduca en {Math.ceil(left / 60)} min · sirve una sola vez</span>
            <button
              className="cs"
              onClick={() => {
                void invoke("pair_cancel");
                setPairing(null);
              }}
            >
              Cancelar
            </button>
          </div>
        ) : (
          <button
            className="pair-btn cs"
            disabled={status.pairingAvailable === false}
            onClick={async () => {
              setMessage(null);
              try {
                setPairing(await invoke("pair_start"));
                setNow(Date.now());
              } catch (error) {
                setMessage(String(error));
              }
            }}
          >
            {status.paired ? "Vincular otro celular" : "Vincular celular"}
          </button>
        )}
        {message && <div className="muted">{message}</div>}
      </div>
    );
  }

  return (
    <div className="syncp">
      {status.paired && !relink ? (
        <div className={`sync-line ${status.state}`}>
          {line}
          <button className="link" onClick={() => void invoke("sync_now")}>
            ahora
          </button>
          <button className="link" disabled={status.pairingAvailable === false} onClick={() => { setRelink(true); setMessage(null); }}>
            Volver a vincular
          </button>
        </div>
      ) : (
        <form
          className="pair-form"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setMessage(null);
            try {
              await invoke("pair_join", { code });
              setCode("");
              setRelink(false);
              setMessage("Vinculado. Sincronizando…");
            } catch (err) {
              setMessage(String(err));
            } finally {
              setBusy(false);
            }
          }}
        >
          <span>{status.paired ? "Volver a vincular con mi PC" : "Vincular con mi PC"}</span>
          {status.paired && <span className="muted">Tus notas se conservan. Escribe el nuevo código que muestra el PC.</span>}
          <input
            className="field cs"
            inputMode="numeric"
            maxLength={7}
            placeholder="código de 6 dígitos"
            value={code}
            disabled={busy || status.pairingAvailable === false}
            onChange={(e) => setCode(e.target.value)}
          />
          <button className="pair-btn cs" disabled={busy || status.pairingAvailable === false || code.replace(/\D/g, "").length !== 6}>
            {busy ? "Vinculando…" : "Vincular"}
          </button>
          {status.paired && <button type="button" className="link" disabled={busy} onClick={() => { setRelink(false); setCode(""); }}>Cancelar</button>}
        </form>
      )}
      {!relink && status.error && <div className="muted" role="status">{status.error}</div>}
      {message && <div className="muted">{message}</div>}
    </div>
  );
}
