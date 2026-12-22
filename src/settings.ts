import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { onEvent } from "./sync";
import type { Place } from "./weather";

/** Ajustes de este dispositivo (los guarda el núcleo en un archivo aparte; no se sincronizan). */
export interface Settings {
  theme: "light" | "dark" | "system";
  startInTab: boolean;
  edgePosition: "left" | "center" | "right";
  edgeSize: "normal" | "large";
  edgeOpen: "hover" | "click";
  edgeStart: "recent" | "agenda" | "pinned" | "last";
  edgeBadge: "pinned" | "today" | "none";
  hideFullscreen: boolean;
  reminders: boolean;
  shortcut: boolean;
  /** Clima: lo único de la app que consulta un servicio de internet. */
  weather: boolean;
  weatherPlace: Place | null;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: "light",
  startInTab: false,
  edgePosition: "right",
  edgeSize: "normal",
  edgeOpen: "hover",
  edgeStart: "recent",
  edgeBadge: "pinned",
  hideFullscreen: true,
  reminders: true,
  shortcut: true,
  weather: false,
  weatherPlace: null,
};

interface View {
  settings: Settings;
  /** `null` si aquí no se puede iniciar con el sistema (celular o versión de desarrollo). */
  autostart: boolean | null;
}

export interface SettingsControl extends View {
  /** Ya se leyeron del núcleo (antes de eso son los valores de fábrica). */
  ready: boolean;
  error: string | null;
  update: (patch: Partial<Settings>) => void;
  setAutostart: (on: boolean) => void;
}

/** Ajustes compartidos por las dos ventanas; también aplica el tema a la página. */
export function useSettings(): SettingsControl {
  const [view, setView] = useState<View>({ settings: DEFAULT_SETTINGS, autostart: null });
  /** Lo último elegido: dos cambios seguidos no se pisan aunque la página aún no se redibuje. */
  const latest = useRef(view);
  const show = useCallback((v: View) => {
    latest.current = v;
    setView(v);
  }, []);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const v = await invoke<View | null>("get_settings");
      if (v) show(v);
    } catch {
      // Con los valores de fábrica la app sigue funcionando.
    }
    setReady(true);
  }, [show]);

  useEffect(() => {
    void load();
    return onEvent<View>("settings-changed", show);
  }, [load, show]);

  const { theme } = view.settings;
  useEffect(() => {
    const system = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      document.documentElement.dataset.theme = theme === "system" ? (system.matches ? "dark" : "light") : theme;
    };
    apply();
    system.addEventListener("change", apply);
    return () => system.removeEventListener("change", apply);
  }, [theme]);

  // El cambio se ve al instante; si no se pudo guardar, vuelve lo que tiene el núcleo.
  const run = (next: View, save: Promise<unknown>) => {
    setError(null);
    show(next);
    save.catch((e) => {
      setError(String(e));
      void load();
    });
  };

  const update = (patch: Partial<Settings>) => {
    const settings = { ...latest.current.settings, ...patch };
    run({ ...latest.current, settings }, invoke("set_settings", { settings }));
  };
  const setAutostart = (on: boolean) => run({ ...latest.current, autostart: on }, invoke("set_autostart", { enabled: on }));

  return { ...view, ready, error, update, setAutostart };
}
