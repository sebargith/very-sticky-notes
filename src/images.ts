import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import type { ImageRef } from "./api";
import { onEvent } from "./sync";

/** Lado más largo al guardar: nítida a pantalla completa sin llenar el celular. */
const MAX_SIDE = 2000;
/** Hasta aquí una captura se guarda tal cual, sin pérdida. */
const KEEP_PNG_BYTES = 1.5 * 1024 * 1024;
const KEEP_GIF_BYTES = 8 * 1024 * 1024;

export const imageFiles = (list: Iterable<File> | null | undefined) =>
  [...(list ?? [])].filter((f) => f.type.startsWith("image/"));

function base64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",", 2)[1] ?? "");
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

/**
 * Achica la imagen si hace falta y la guarda. Las fotos se vuelven a codificar, y con eso
 * pierden los datos ocultos de la cámara (el lugar donde se tomaron, por ejemplo).
 */
export async function importImage(file: File): Promise<ImageRef> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error("Ese archivo no es una imagen que se pueda abrir.");
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  let w = bitmap.width;
  let h = bitmap.height;
  let blob: Blob = file;
  const keep =
    (file.type === "image/gif" && file.size <= KEEP_GIF_BYTES) ||
    (file.type === "image/png" && scale === 1 && file.size <= KEEP_PNG_BYTES);
  if (!keep) {
    w = Math.max(1, Math.round(w * scale));
    h = Math.max(1, Math.round(h * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, w, h);
    blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("No se pudo preparar la imagen."))), "image/webp", 0.86),
    );
  }
  bitmap.close();
  return { id: await invoke<string>("add_image", { data: await base64(blob) }), w, h };
}

const loaded = new Map<string, Promise<string | null>>();

function load(id: string): Promise<string | null> {
  let p = loaded.get(id);
  if (!p) {
    p = invoke<ArrayBuffer | number[]>("read_image", { id })
      .then((data) => {
        const bytes = new Uint8Array(data);
        return bytes.length ? URL.createObjectURL(new Blob([bytes])) : null;
      })
      .catch(() => null);
    loaded.set(id, p);
    // Si aún no llega del otro dispositivo, se vuelve a pedir en el próximo cambio.
    void p.then((url) => url ?? loaded.delete(id));
  }
  return p;
}

/** Dirección local de una imagen; `null` si aún no llega y `undefined` mientras se carga. */
export function useImage(id: string): string | null | undefined {
  const [url, setUrl] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let off = false;
    const get = () => void load(id).then((u) => !off && setUrl(u));
    get();
    const stop = onEvent("notes-changed", get);
    return () => {
      off = true;
      stop();
    };
  }, [id]);
  return url;
}

/** Imágenes pegadas (Ctrl+V) o soltadas en cualquier parte de la ventana. */
export function useImageInput(onFiles: (files: File[]) => void, enabled = true) {
  const [over, setOver] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    const onPaste = (e: ClipboardEvent) => {
      const files = imageFiles(e.clipboardData?.files);
      // Al copiar de una planilla vienen el texto y una foto de las celdas: vale el texto.
      if (!files.length || e.clipboardData?.getData("text/plain")) return;
      e.preventDefault();
      onFiles(files);
    };
    const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
    const onOver = (e: DragEvent) => hasFiles(e) && setOver(true);
    const onLeave = (e: DragEvent) => !e.relatedTarget && setOver(false);
    const onDrop = (e: DragEvent) => {
      setOver(false);
      const files = imageFiles(e.dataTransfer?.files);
      if (files.length) onFiles(files);
    };
    document.addEventListener("paste", onPaste);
    document.addEventListener("dragover", onOver);
    document.addEventListener("dragleave", onLeave);
    document.addEventListener("drop", onDrop);
    return () => {
      document.removeEventListener("paste", onPaste);
      document.removeEventListener("dragover", onOver);
      document.removeEventListener("dragleave", onLeave);
      document.removeEventListener("drop", onDrop);
      setOver(false);
    };
  });
  return over;
}
