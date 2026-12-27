export type SharedFile = { name: string; size: number };

export interface SharedItem {
  id: string;
  text: string;
  created: number;
  sent: boolean;
  pending: boolean;
  files: SharedFile[];
}

export function fileSize(bytes: number): string {
  const units = ["B", "KB", "MB", "GB", "TB", "PB"];
  let i = 0;
  while (bytes >= 1024 && i < units.length - 1) {
    bytes /= 1024;
    i++;
  }
  return `${bytes.toLocaleString("es", { maximumFractionDigits: 1 })} ${units[i]}`;
}

// Evita interpretar HTML, Markdown o enlaces entre notas. El enlace se abre solo
// al pulsarlo. Al seleccionar o copiar se conserva exactamente el texto recibido.
export function sharedParts(text: string) {
  const parts: { text: string; url?: string }[] = [];
  let last = 0;
  for (const match of text.matchAll(/(?<![\p{L}\p{N}])(?:https?:\/\/|www\.)[^\s<>"]+/giu)) {
    const label = match[0].replace(/[.,;:!?'*\]]+$/, "");
    const end = label.endsWith(")") && !label.includes("(") ? label.slice(0, -1) : label;
    try {
      const url = new URL(/^www\./i.test(end) ? `https://${end}` : end);
      if (url.username || url.password || !/^https?:$/.test(url.protocol)) continue;
      const start = match.index!;
      if (start > last) parts.push({ text: text.slice(last, start) });
      parts.push({ text: end, url: url.href });
      last = start + end.length;
    } catch { /* Texto literal si no es una dirección web válida. */ }
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}

// Android necesita llamadas JSON. Un solo bloque en memoria y en vuelo a la vez.
const BLOCK = 384 * 1024;
async function encode(file: Blob) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let raw = "";
  for (let i = 0; i < bytes.length; i += 8192) {
    raw += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(raw);
}

type Call = (cmd: string, args: Record<string, unknown>) => Promise<unknown>;

export async function queueShared(text: string, files: File[], call: Call): Promise<void> {
  if (!text.trim() && !files.length) throw "Escribe algo o adjunta un archivo.";
  const staged: { id: string; name: string }[] = [];
  try {
    for (const file of files) {
      const id = crypto.randomUUID();
      staged.push({ id, name: file.name });
      // Los archivos vacíos también necesitan un identificador y un bloque.
      for (let pos = 0; pos === 0 || pos < file.size; pos += BLOCK) {
        const data = await encode(file.slice(pos, pos + BLOCK));
        await call("shared_chunk", { id, data });
      }
    }
    await call("shared_send", { text, files: staged });
  } catch (error) {
    if (staged.length) await call("shared_cancel", { ids: staged.map(f => f.id) }).catch(() => {});
    throw typeof error === "string" ? error : "No se pudo preparar el envío.";
  }
}

/** Solo avisa de cambios, sin incluir contenido en eventos ni en los avisos. */
export async function sendShared(text: string, files: File[]): Promise<void> {
  const { invoke } = await import("@tauri-apps/api/core");
  await queueShared(text, files, invoke);
  window.dispatchEvent(new Event("shared-changed"));
  if (/Android/i.test(navigator.userAgent)) {
    // Ya está en la cola persistente. Si falla el aviso, no duplicar el envío.
    await invoke("transfer_settings", { action: "sendShared" }).catch(() => {
      window.dispatchEvent(new Event("shared-waiting"));
    });
  }
}
