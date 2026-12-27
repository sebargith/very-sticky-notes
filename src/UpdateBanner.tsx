import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";

export const isAndroid = /Android/i.test(navigator.userAgent);

interface UpdateInfo {
  version: string;
  size: number;
  local: boolean;
}

type State =
  | { kind: "idle" | "checking" }
  | { kind: "available"; info: UpdateInfo }
  | { kind: "busy"; info: UpdateInfo }
  | { kind: "confirm" }
  | { kind: "error"; message: string };

const onlyPC = "update-local-only";
const online = () => localStorage.getItem(onlyPC) !== "yes";
let lastCheck = 0;

export function UpdateBanner({ manual = false }: { manual?: boolean }) {
  const [localOnly, setLocalOnly] = useState(() => !online());
  const [state, setState] = useState<State>({ kind: "idle" });

  const check = () => {
    const allowPublic = online();
    if (manual) setState({ kind: "checking" });
    invoke<UpdateInfo | null>("update_check", { online: allowPublic })
      .then(info => {
        if (allowPublic !== online()) return;
        if (info) setState({ kind: "available", info });
        else setState(manual ? { kind: "error", message: "No hay actualizaciones disponibles." } : {kind:"idle"});
      })
      .catch(e => { if (manual) setState({kind:"error",message:String(e)}); });
  };

  useEffect(() => {
    if (!isAndroid || manual) return;
    const resume = () => {
      if (document.hidden || Date.now() - lastCheck < 3600000) return;
      lastCheck = Date.now();
      check();
    };
    const reset = () => { lastCheck = 0; setState({kind:"idle"}); };
    resume();
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("update-source", reset);
    return () => {
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("update-source", reset);
    };
  }, [manual]);

  if (state.kind === "idle" || state.kind === "checking") return manual ? (
    <section>
      <h4>Actualizaciones</h4>
      <label className="set-row">
        <span className="set-txt"><b>Usar solo mi PC</b>
          <small>Si está desactivado, se consulta GitHub Releases cuando el PC no ofrece una versión nueva. GitHub puede ver tu IP.</small>
        </span>
        <input type="checkbox" disabled={state.kind === "checking"} checked={localOnly} onChange={e => {
          setLocalOnly(e.target.checked);
          localStorage.setItem(onlyPC, e.target.checked ? "yes" : "no");
          window.dispatchEvent(new Event("update-source"));
        }} />
      </label>
      <button className="link" disabled={state.kind === "checking"} onClick={check}>
        {state.kind === "checking" ? "Buscando…" : "Buscar actualizaciones"}
      </button>
    </section>
  ) : null;

  const install = async (info: UpdateInfo) => {
    setState({ kind: "busy", info });
    try {
      await invoke("update_install", { version: info.version, local: info.local, online: online() });
      setState({ kind: "confirm" });
    } catch (e) {
      setState({ kind: "error", message: String(e) });
    }
  };

  return (
    <div className="update" role="status">
      {state.kind === "available" && (
        <>
          <span>
            Versión {state.info.version} · {state.info.local ? "Tu PC" : "GitHub"} ({(state.info.size / 1048576).toFixed(1)} MB)
          </span>
          <button className="cs" onClick={() => void install(state.info)}>
            Actualizar
          </button>
        </>
      )}
      {state.kind === "busy" && <span>Descargando la versión {state.info.version}…</span>}
      {state.kind === "confirm" && <span>Confirma la instalación si Android lo solicita.</span>}
      {(state.kind === "confirm" || state.kind === "available") && <button className="cs" onClick={() => setState({kind:"idle"})}>Cerrar</button>}
      {state.kind === "error" && (
        <>
          <span>{state.message}</span>
          <button className="cs" onClick={() => setState({ kind: "idle" })}>
            Cerrar
          </button>
        </>
      )}
    </div>
  );
}
