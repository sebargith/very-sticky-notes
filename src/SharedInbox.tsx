import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { holdUpdate, useHoldUpdate } from "./desktopUpdate";
import { Icon } from "./icons";
import { fileSize, sendShared, sharedParts, type SharedFile, type SharedItem } from "./shared";
import { isAndroid } from "./UpdateBanner";
import "./SharedInbox.css";

export { ShareSelection, useShareSelection } from "./ShareSelection";

const device = isAndroid ? "mi PC" : "mi celular";
const send = (
  <svg className="ico" viewBox="0 0 16 16" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
    <path d="M14.5 1.5 10.3 14l-3-5.4L2 5.8zM7.3 8.6l7.2-7.1" />
  </svg>
);

// El panel de hover se desmonta al salir. Mantener el borrador solo en memoria,
// en esta ventana, incluso al cambiar de pestaña durante un envío.
const blank = { text: "", files: [] as File[], busy: false, error: "" };
let draft = blank;
const subscribers = new Set<() => void>();
function subscribe(cb: () => void) {
  subscribers.add(cb);
  return () => { subscribers.delete(cb); };
}
function edit(patch: Partial<typeof blank>) {
  draft = { ...draft, error: "", ...patch };
  subscribers.forEach(cb => cb());
}

type Props = { onHolding?: (active: boolean) => void };
function Composer({ onHolding }: Props) {
  const { text, files, busy, error } = useSyncExternalStore(subscribe, () => draft);
  const input = useRef<HTMLInputElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const hold = useRef(onHolding);
  hold.current = onHolding;
  useHoldUpdate(!!text || !!files.length);

  useEffect(() => {
    const picker = input.current!;
    const done = () => hold.current?.(false);
    picker.addEventListener("cancel", done);
    return () => {
      picker.removeEventListener("cancel", done);
      done();
    };
  }, []);

  useLayoutEffect(() => {
    const field = area.current!;
    field.style.height = "auto";
    field.style.height = field.scrollHeight + "px";
  }, [text]);

  const ready = !busy && (!!files.length || !!text.trim());
  const add = (items: FileList | null) => {
    if (!draft.busy && items?.length) edit({ files: [...draft.files, ...Array.from(items)] });
  };

  const submit = async () => {
    if (!ready || draft.busy) return;
    const done = holdUpdate();
    hold.current?.(true);
    edit({ busy: true });
    try {
      await sendShared(text, files);
      edit(blank);
    } catch (error) {
      edit({ busy: false, error: typeof error === "string" ? error : "No se pudo preparar el envío." });
    } finally {
      done();
      hold.current?.(false);
    }
  };

  return (
    <form className="si-compose" onSubmit={e => { e.preventDefault(); void submit(); }}>
      {error && <div className="si-error" role="alert">{error}</div>}
      {!!files.length && (
        <div className="si-selection">
          {files.map((file, i) => (
            <button type="button" key={i} disabled={busy} aria-label={"Quitar " + file.name}
              onClick={() => edit({ files: files.filter((_, j) => i !== j) })}>
              <bdi>{file.name}</bdi><small>{fileSize(file.size)}</small>{Icon.close}
            </button>
          ))}
        </div>
      )}
      <div className="si-entry">
        <input hidden type="file" multiple ref={input} onChange={e => {
          hold.current?.(false);
          add(e.target.files);
          e.target.value = "";
        }} />
        <button type="button" aria-label="Adjuntar archivos" title="Adjuntar archivos" disabled={busy}
          onClick={() => { hold.current?.(true); input.current?.click(); }}>{Icon.clip}</button>
        <textarea ref={area} rows={1} disabled={busy} spellCheck={false} autoComplete="off"
          placeholder={busy ? "Preparando…" : "Enviar a " + device + "…"} aria-label={"Texto para " + device}
          value={text} onChange={e => edit({ text: e.target.value })}
          onPaste={e => {
            if (e.clipboardData.files.length) {
              add(e.clipboardData.files);
              if (!e.clipboardData.getData("text/plain")) e.preventDefault();
              e.stopPropagation();
            }
          }}
          onKeyDown={e => {
            if (e.ctrlKey && e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void submit();
            }
          }}
        />
        <button type="submit" className="si-send" disabled={!ready} aria-label={"Enviar a " + device}
          title={"Enviar a " + device + " (Ctrl+Enter)"}>{send}<span>{busy ? "Preparando…" : "Enviar"}</span></button>
      </div>
    </form>
  );
}

type Notice = (message: string) => void;
type AttachmentProps = { id: string; index: number; file: SharedFile; notify: Notice };

function Attachment({ id, index, file, notify }: AttachmentProps) {
  const row = useRef<HTMLDivElement>(null);
  const viewer = useRef<HTMLDialogElement>(null);
  const [url, setUrl] = useState("");
  const [saving, setSaving] = useState(false);

  // El núcleo identifica PNG, JPEG, GIF y WebP por sus bytes. No se intenta
  // abrir un adjunto por su extensión ni cargar recursos de páginas externas.
  useEffect(() => {
    if (!file.size || file.size > 16 * 1024 * 1024) return;
    let active = true;
    let src = "";
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      void invoke<ArrayBuffer | number[]>("shared_preview", { id, index }).then(data => {
        if (!active) return;
        const bytes = new Uint8Array(data);
        if (bytes.length) {
          src = URL.createObjectURL(new Blob([bytes]));
          setUrl(src);
        }
      }).catch(() => {});
    });
    observer.observe(row.current!);
    return () => {
      active = false;
      observer.disconnect();
      if (src) URL.revokeObjectURL(src);
    };
  }, [id, index, file.size]);

  const save = async () => {
    setSaving(true);
    try {
      await invoke("shared_save", { id, index });
      if (isAndroid) await invoke("transfer_settings", { action: "exportShared" });
      notify(isAndroid ? "Guardando en la carpeta de transferencias" : "Archivo guardado");
    } catch {
      notify("No se pudo guardar el archivo. Revisa la carpeta de destino.");
    } finally { setSaving(false); }
  };

  return (
    <div className="si-file" ref={row}>
      {url ? (
        <>
          <button className="si-thumb" title="Ampliar imagen" aria-label={"Ampliar " + file.name} onClick={() => viewer.current?.showModal()}>
            <img alt="" src={url} draggable={false} onError={() => setUrl("")} />
          </button>
          <dialog ref={viewer} className="viewer" aria-label="Imagen adjunta" onClick={() => viewer.current?.close()}>
            <img alt={file.name} src={url} />
            <button className="close" aria-label="Cerrar imagen">{Icon.close}</button>
          </dialog>
        </>
      ) : <span className="si-generic">{Icon.note}</span>}
      <div className="si-filename"><bdi>{file.name}</bdi><small>{fileSize(file.size)}</small></div>
      <button title="Guardar archivo" aria-label={"Guardar " + file.name} disabled={saving} onClick={save}>
        {Icon.download}<span>{saving ? "Guardando…" : "Guardar"}</span>
      </button>
    </div>
  );
}

function Message({ text, notify }: { text: string; notify: Notice }) {
  const body = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [clipped, setClipped] = useState(false);
  const parts = useMemo(() => sharedParts(text), [text]);
  useLayoutEffect(() => {
    if (open) return;
    const el = body.current!;
    const measure = () => setClipped(el.scrollHeight > el.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [open, text]);
  return (
    <>
      <div ref={body} className={"si-text" + (open ? "" : " si-fold")} dir="auto">
        {parts.map((part, i) => part.url ? (
          <a key={i} href={part.url} rel="noreferrer" onClick={e => {
            e.preventDefault();
            void openUrl(part.url!).catch(() => notify("No se pudo abrir el enlace."));
          }}>{part.text}</a>
        ) : part.text)}
      </div>
      {(clipped || open) && (
        <button className="si-read" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Ver menos" : "Ver todo"}{Icon.chevron(open ? "up" : "down")}
        </button>
      )}
    </>
  );
}

function stamp(ms: number) {
  const d = new Date(ms);
  const now = new Date();
  const date = d.toDateString() === now.toDateString() ? "" :
    d.toLocaleDateString("es", { day: "numeric", month: "short", year: d.getFullYear() === now.getFullYear() ? undefined : "numeric" }) + " · ";
  return date + d.toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
}

function Entry({ item, notify }: { item: SharedItem; notify: Notice }) {
  const { id, text, files, sent, pending } = item;
  const confirm = useRef<HTMLDialogElement>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      notify("Texto copiado");
    } catch { notify("No se pudo copiar. Selecciona el texto para copiarlo."); }
  };
  const remove = async () => {
    confirm.current?.close();
    try {
      await invoke("shared_delete", { id });
      window.dispatchEvent(new Event("shared-changed"));
    } catch { notify("No se pudo eliminar el envío."); }
  };
  return (
    <article className="si-item" data-state={pending ? "pending" : sent ? "sent" : "received"}>
      <header>
        <strong>{pending ? Icon.repeat : sent ? send : Icon.download}{pending ? "En cola" : sent ? "Enviado" : "Recibido"}</strong>
        <time>{stamp(item.created)}</time>
        {text && <button aria-label="Copiar texto" title="Copiar texto" onClick={copy}>{Icon.copy}<span>Copiar</span></button>}
        {!pending && (
          <>
            <button title="Eliminar de este dispositivo" aria-label="Eliminar de este dispositivo"
              onClick={() => confirm.current?.showModal()}>{Icon.trash}</button>
            <dialog className="si-confirm" ref={confirm} aria-label="Eliminar de este dispositivo">
              <h3>¿Eliminar este envío?</h3>
              <p>Se borrará de este dispositivo junto con sus adjuntos. La copia del otro dispositivo se conservará.</p>
              <div>
                <button onClick={() => confirm.current?.close()}>Cancelar</button>
                <button onClick={remove}>Eliminar aquí</button>
              </div>
            </dialog>
          </>
        )}
      </header>
      {text && <Message text={text} notify={notify} />}
      {files.map((file, i) => <Attachment key={i} file={file} id={id} index={i} notify={notify} />)}
    </article>
  );
}

export function SharedInbox({ onHolding }: Props) {
  const [items, setItems] = useState<SharedItem[]>();
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const list = useRef<HTMLDivElement>(null);
  const timer = useRef<number>(0);
  const notify = (msg: string) => {
    setNotice(msg);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setNotice(""), 3500);
  };
  useEffect(() => {
    // El servicio de Android recibe también sin WebView. Refrescar únicamente
    // mientras esta vista está abierta, sin solapar consultas ni mover el scroll.
    let stopped = false;
    let reading = false;
    let again = false;
    const refresh = async () => {
      if (document.hidden || stopped) return;
      if (reading) { again = true; return; }
      reading = true;
      try {
        const entries = await invoke<SharedItem[]>("shared_list");
        if (!stopped) {
          setItems(prev => prev?.length === entries.length && prev.every((x, i) =>
            x.id === entries[i].id && x.pending === entries[i].pending) ? prev : entries);
          setError("");
        }
      } catch (reason) {
        if (!stopped) {
          setItems(undefined);
          setError(typeof reason === "string" ? reason : "No se pudo cargar la bandeja. Reintentando…");
        }
      }
      finally {
        reading = false;
        if (again) { again = false; void refresh(); }
      }
    };
    const changed = () => {
      void refresh();
      list.current?.scrollTo(0, 0);
    };
    const waiting = () => notify("En cola. Activa las transferencias para enviarlo.");
    void refresh();
    const tick = window.setInterval(refresh, 3000);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("shared-changed", changed);
    window.addEventListener("shared-waiting", waiting);
    return () => {
      stopped = true;
      window.clearInterval(tick);
      window.clearTimeout(timer.current);
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("shared-changed", changed);
      window.removeEventListener("shared-waiting", waiting);
    };
  }, []);

  const q = query.trim().toLowerCase();
  const visible = !q ? items : items?.filter(item => item.text.toLowerCase().includes(q) ||
    item.files.some(f => f.name.toLowerCase().includes(q)));

  return (
    <section className="shared-inbox" aria-label="Envíos">
      {!!items?.length && (
        <label className="si-filter">
          {Icon.search}
          <input type="search" value={query} autoComplete="off" spellCheck={false} placeholder="Buscar texto o archivo"
            aria-label="Buscar en Envíos" onChange={e => { setQuery(e.target.value); list.current?.scrollTo(0, 0); }} />
        </label>
      )}
      {error && <div className="si-error" role="alert">{error}</div>}
      <div className="si-list" ref={list}>
        {!error && !items && <p role="status">Cargando…</p>}
        {!error && items?.length === 0 && (
          <div className="si-empty">
            <div>{send}</div>
            <h2>Entre tu PC y tu celular</h2>
            <p>{isAndroid ? <>Selecciona texto y pulsa <b>Enviar a mi PC</b> en el menú de selección o en Compartir.</>
              : <>Selecciona texto y pulsa <b>Ctrl + Alt + Enter</b> en las aplicaciones compatibles.</>}</p>
            <p>También puedes escribir aquí y adjuntar archivos.</p>
            <small>{Icon.lock(true)}Cifrado de extremo a extremo</small>
          </div>
        )}
        {!!items?.length && !visible?.length && <p>No hay coincidencias.</p>}
        {visible?.map(item => <Entry key={item.id} item={item} notify={notify} />)}
      </div>
      {notice && <div role="status" className="si-notice">{notice}</div>}
      <Composer onHolding={onHolding} />
    </section>
  );
}
