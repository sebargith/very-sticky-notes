import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { holdUpdate } from "./desktopUpdate";
import { Icon } from "./icons";
import { sendShared } from "./shared";
import { isAndroid } from "./UpdateBanner";

interface SelectionMenu {
  x: number;
  y: number;
  text: string;
  field?: HTMLInputElement | HTMLTextAreaElement;
}

// Limitar el menú a las notas y los envíos. Nunca leer los campos de vinculación,
// contraseñas ni el portapapeles al abrir el menú.
function selection(event: MouseEvent): SelectionMenu | null {
  const el = event.target;
  if (!(el instanceof HTMLElement) || event.shiftKey || event.defaultPrevented ||
      document.querySelector("dialog[open]") || el.closest("a")) return null;
  const point = { x: event.clientX, y: event.clientY };
  if ((el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && el.type === "text"))
    && el.matches(".title,.ee-title,.txt,.body,.ee-body,.cap input,.si-entry textarea")) {
    const text = el.value.slice(el.selectionStart ?? 0, el.selectionEnd ?? 0);
    return text.trim() ? { ...point, text, field: el } : null;
  }
  const root = el.closest(".rich,.si-text");
  const range = window.getSelection();
  if (!root || !range || !root.contains(range.anchorNode) || !root.contains(range.focusNode)) return null;
  const text = range.toString();
  return text.trim() ? { ...point, text } : null;
}

export function useShareSelection() {
  const [menu, setMenu] = useState<SelectionMenu | null>(null);
  const [notice, setNotice] = useState("");
  const panel = useRef<HTMLDivElement>(null);
  const timer = useRef<number>(0);
  const notify = (message: string) => {
    setNotice(message);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setNotice(""), 3000);
  };

  useEffect(() => {
    // En Android la selección se integra con el menú de texto nativo.
    if (isAndroid) return;
    const show = (event: MouseEvent) => {
      const selected = selection(event);
      if (selected) event.preventDefault();
      setMenu(selected);
    };
    document.addEventListener("contextmenu", show);
    return () => {
      document.removeEventListener("contextmenu", show);
      window.clearTimeout(timer.current);
    };
  }, []);

  useLayoutEffect(() => {
    if (!menu) return;
    const el = panel.current!;
    el.style.left = Math.max(5, Math.min(menu.x, innerWidth - el.offsetWidth - 5)) + "px";
    el.style.top = Math.max(5, Math.min(menu.y, innerHeight - el.offsetHeight - 5)) + "px";
    const close = () => setMenu(null);
    const outside = (e: Event) => { if (!el.contains(e.target as Node)) close(); };
    const keys = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        e.preventDefault();
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        const buttons = Array.from(el.querySelectorAll("button"));
        let i = buttons.indexOf(document.activeElement as HTMLButtonElement);
        if (i < 0 && e.key === "ArrowUp") i = 0;
        buttons[(i + (e.key === "ArrowUp" ? -1 : 1) + buttons.length) % buttons.length].focus();
        return;
      } else if (el.contains(e.target as Node) && [" ", "Enter"].includes(e.key)) return;
      close();
    };
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("scroll", outside, true);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    window.addEventListener("keydown", keys, true);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("scroll", outside, true);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
      window.removeEventListener("keydown", keys, true);
    };
  }, [menu]);

  async function run(action: "send" | "copy" | "cut" | "paste") {
    if (!menu) return;
    setMenu(null);
    const done = holdUpdate();
    try {
      if (action === "send") {
        await sendShared(menu.text, []);
        notify("En cola para el celular");
      } else if (action === "copy") {
        await navigator.clipboard.writeText(menu.text);
      } else if (menu.field?.isConnected) {
        const field = menu.field;
        field.focus();
        const inserted = action === "paste" ? await navigator.clipboard.readText() : "";
        // Si el editor cambió durante el acceso al portapapeles, no modificar nada.
        if (document.activeElement !== field || field.value.slice(field.selectionStart ?? 0, field.selectionEnd ?? 0) !== menu.text) return;
        if (action === "cut" ? !document.execCommand("cut") : inserted && !document.execCommand("insertText", false, inserted))
          notify("Usa el atajo de teclado para editar el texto.");
      }
    } catch (error) {
      notify(action === "send" && typeof error === "string" ? error : "No se pudo completar la acción.");
    } finally { done(); }
  }
  return (
    <>
      {menu && (
        <div ref={panel} className="si-menu" role="menu" aria-label="Texto seleccionado" onMouseDown={e => e.preventDefault()}>
          <button role="menuitem" onClick={() => void run("send")}>{Icon.open}Enviar a mi celular</button>
          <button role="menuitem" onClick={() => void run("copy")}>{Icon.copy}Copiar <kbd>Ctrl+C</kbd></button>
          {menu.field && !menu.field.readOnly && (
            <>
              <button role="menuitem" onClick={() => void run("cut")}>Cortar <kbd>Ctrl+X</kbd></button>
              <button role="menuitem" onClick={() => void run("paste")}>Pegar <kbd>Ctrl+V</kbd></button>
            </>
          )}
        </div>
      )}
      {notice && <div className="si-toast" role="status">{notice}</div>}
    </>
  );
}

export function ShareSelection() {
  return useShareSelection();
}
