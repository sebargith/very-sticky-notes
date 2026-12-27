// Lectura por lotes para directorios que superan el tamaño de una página del WebView.

type Item = { file: File; name: string };

async function collect(entry: FileSystemEntry, prefix: string, items: Item[]) {
  const name = prefix + entry.name;
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
    items.push({ file, name });
    return;
  }
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  for (;;) {
    const batch = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
    if (!batch.length) return;
    for (const child of batch) await collect(child, name + "/", items);
  }
}

// El WebView solo permite obtener los objetos durante el evento de soltar.
export async function dropped(data: DataTransfer) {
  const text = data.getData("text/plain") || data.getData("text/uri-list").split(/\r?\n/).find(x => !x.startsWith("#")) || "";
  const files = Array.from(data.files);
  const entries = Array.from(data.items).map(i => i.webkitGetAsEntry?.()).filter(e => e != null);
  const items: Item[] = [];
  if (entries.length) {
    for (const entry of entries) await collect(entry, "", items);
  } else for (const file of files) items.push({ file, name: file.name });
  return { items, text: text.trim() ? text : "" };
}

export async function saveDrop({ file, name }: Item, send: boolean) {
  const { invoke } = await import("@tauri-apps/api/core");
  const id = crypto.randomUUID();
  const block = 1024 * 1024;
  for (let offset = 0; offset < file.size || offset === 0; offset += block) {
    const bytes = await file.slice(offset, offset + block).arrayBuffer();
    await invoke("drop_chunk", bytes, { headers: { "x-drop-id": id } });
  }
  return invoke<string>("finish_drop", { id, name, send });
}
