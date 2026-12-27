import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { Icon } from "./icons";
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

/** Sincronización en la barra lateral y en el inicio del celular. */
export function SyncPanel({ home = false }: { home?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const pin = useRef<HTMLInputElement>(null);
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

  if (!status || (home && status.role === "pc")) return null;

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
            <span>En el celular, abre Recientes → «Vincular mi PC» e introduce este código.</span>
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

  const unavailable = status.pairingAvailable === false;
  const syncing = status.state === "syncing";
  const retry = status.state === "offline" || status.state === "error";
  const run = async () => {
    if (busy || syncing) return;
    setBusy(true);
    setMessage(null);
    try { await invoke("sync_now"); }
    catch {
      setMessage("No se pudo iniciar la sincronización.");
      if (!dialog.current?.open) dialog.current?.showModal();
    }
    finally { setBusy(false); }
  };
  const open = () => {
    setMessage(null);
    dialog.current?.showModal();
    if (!status.paired) pin.current?.focus();
  };
  const label = unavailable ? "Revisar vínculo" : !status.paired ? "Vincular mi PC"
    : syncing ? "Sincronizando…" : status.state === "error" ? "Revisar vínculo" : retry ? "PC sin conexión"
    : status.lastSyncMs ? "PC · " + ago(status.lastSyncMs, now) : "Mi PC";
  return (
    <div className={home ? "pc-shortcut" : "syncp pc-sidebar"}>
      <button className="pc-details" onClick={open} aria-haspopup="dialog">
        {Icon.pc}
        {status.paired && <i className={status.state} />}
        <span>{label}</span>{Icon.chevron("right")}
      </button>
      {home && status.paired && (
        <button className="pc-run" onClick={() => void run()} disabled={busy || syncing}>
          {Icon.repeat}{retry ? "Reintentar" : "Sincronizar"}
        </button>
      )}
      <dialog className="set-dialog pc-dialog" ref={dialog} aria-label="Sincronización con mi PC"
        onClick={e => { if (e.target === e.currentTarget && !busy) dialog.current?.close(); }}
        onCancel={e => { if (busy) e.preventDefault(); }}
        onClose={() => { setCode(""); setRelink(false); setMessage(null); }}>
        <div className="set-box">
          <header>{Icon.pc}<h2>{relink ? "Volver a vincular" : status.paired || unavailable ? "Mi PC" : "Vincular mi PC"}</h2>
            <button disabled={busy} aria-label="Cerrar" onClick={() => dialog.current?.close()}>{Icon.close}</button>
          </header>
          <div className="pc-body">
            {unavailable ? <p role="alert">{status.error}</p> : status.paired && !relink ? (
              <>
                <strong>{peer}</strong>
                <span className={`sync-line ${status.state}`} role="status">{line}</span>
                {status.error && <p>{status.error}</p>}
                <button className="pc-primary" disabled={busy || syncing} onClick={() => void run()}>
                  {syncing ? "Sincronizando…" : "Sincronizar ahora"}
                </button>
                <button className="link" onClick={() => { setRelink(true); setMessage(null); }}>Volver a vincular</button>
              </>
            ) : (
              <form onSubmit={async e => {
                e.preventDefault();
                if (busy || code.length !== 6) return;
                setBusy(true);
                setMessage(null);
                try {
                  await invoke("pair_join", { code });
                  setCode("");
                  setRelink(false);
                  dialog.current?.close();
                } catch (err) {
                  setMessage(String(err));
                  setCode("");
                } finally { setBusy(false); }
              }}>
                <ol>
                  <li>Usa la misma red Wi-Fi en ambos equipos.</li>
                  <li>En la barra lateral de la app del PC, pulsa <b>{status.paired ? "Vincular otro celular" : "Vincular celular"}</b>.</li>
                  <li>Escribe el código del PC.</li>
                </ol>
                <input className="field" ref={pin} inputMode="numeric" enterKeyHint="done"
                  aria-label="Código de seis dígitos" autoComplete="one-time-code" placeholder="000 000"
                  value={code} disabled={busy}
                  onChange={e => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))} />
                <button className="pc-primary" disabled={busy || code.length !== 6}>
                  {busy ? "Buscando tu PC…" : "Vincular y sincronizar"}
                </button>
                {status.paired && <button type="button" className="link" disabled={busy}
                  onClick={() => { setRelink(false); setCode(""); setMessage(null); }}>Cancelar</button>}
              </form>
            )}
            {message && <p role="alert">{message}</p>}
          </div>
        </div>
      </dialog>
    </div>
  );
}
