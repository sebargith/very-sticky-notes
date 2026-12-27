import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";

/**
 * Aviso de que las notas cambiaron: entre la ventana principal y la pestaña del borde,
 * y desde la sincronización con el otro dispositivo (origen "sync", lo emite el núcleo).
 */
const EVENT = "notes-changed";
export type Origin = "main" | "edge" | `nota-${string}`;

const isAndroid = /Android/i.test(navigator.userAgent);

export function notifyChanged(from: Origin) {
  emit(EVENT, { from }).catch(() => {});
  // En el celular, cada cambio local pide sincronizar pronto con el PC.
  if (isAndroid) invoke("sync_now", { afterEdit: true }).catch(() => {});
}

/** Escucha los cambios hechos por la otra ventana. Devuelve la función para dejar de escuchar. */
export function onChanged(self: Origin, cb: () => void): () => void {
  let stop: (() => void) | undefined;
  let cancelled = false;
  listen<{ from: Origin }>(EVENT, (e) => {
    if (e.payload?.from !== self) cb();
  })
    .then((un) => (cancelled ? un() : (stop = un)))
    .catch(() => {});
  return () => {
    cancelled = true;
    stop?.();
  };
}

export function onEvent<T>(name: string, cb: (payload: T) => void): () => void {
  let stop: (() => void) | undefined;
  let cancelled = false;
  listen<T>(name, (e) => cb(e.payload))
    .then((un) => (cancelled ? un() : (stop = un)))
    .catch(() => {});
  return () => {
    cancelled = true;
    stop?.();
  };
}
