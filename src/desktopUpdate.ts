import { useLayoutEffect } from "react";
import { invoke } from "@tauri-apps/api/core";

// Solo viajan un contador y un indicador. No se envía contenido del editor.
const desktop = /Windows/i.test(navigator.userAgent);
let pending = 0;
let sequence = Date.now() * 1000;

export function reportUpdateState() {
  if (!desktop) return;
  const seq = ++sequence;
  void invoke("update_state", { seq, busy: pending > 0 }).catch(() => {
    window.setTimeout(() => { if (seq === sequence) reportUpdateState(); }, 1500);
  });
}

export function holdUpdate() {
  if (++pending === 1) reportUpdateState();
  return () => { if (--pending === 0) reportUpdateState(); };
}

export function useHoldUpdate(block: boolean) {
  useLayoutEffect(() => block ? holdUpdate() : undefined, [block]);
}
