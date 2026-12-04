import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";

export const isAndroid = /Android/i.test(navigator.userAgent);

interface UpdateInfo {
  version: string;
  size: number;
}

type State =
  | { kind: "idle" }
  | { kind: "available"; info: UpdateInfo }
  | { kind: "busy"; info: UpdateInfo }
  | { kind: "confirm" }
  | { kind: "error"; message: string };

/**
 * En Android: al abrir la app busca una versión nueva en tu PC (misma WiFi) y ofrece instalarla.
 * Si el PC no está en la red, no muestra nada.
 */
export function UpdateBanner() {
  const [state, setState] = useState<State>({ kind: "idle" });

  useEffect(() => {
    if (!isAndroid) return;
    invoke<UpdateInfo | null>("update_check")
      .then((info) => info && setState({ kind: "available", info }))
      .catch(() => {});
  }, []);

  if (state.kind === "idle") return null;

  const install = async (info: UpdateInfo) => {
    setState({ kind: "busy", info });
    try {
      await invoke("update_install");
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
            Versión {state.info.version} lista en tu PC ({(state.info.size / 1048576).toFixed(1)} MB)
          </span>
          <button className="cs" onClick={() => void install(state.info)}>
            Actualizar
          </button>
        </>
      )}
      {state.kind === "busy" && <span>Descargando la versión {state.info.version}…</span>}
      {state.kind === "confirm" && <span>Confirma la instalación en la ventana de Android.</span>}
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
