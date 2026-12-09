import { useEffect, useLayoutEffect, useState, type RefObject, type WheelEvent } from "react";

/** ¿El sistema pide menos movimiento? Entonces las salidas no esperan. */
export const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

/** Espera lo que dura una animación de salida (nada si se pidió menos movimiento). */
export const afterExit = (ms: number) =>
  new Promise<void>((done) => window.setTimeout(done, reducedMotion() ? 0 : ms));

/** Duraciones de salida, iguales a las de `motion.css`. */
export const EXIT_MS = { leave: 260, panel: 150 } as const;

/**
 * Indicador que se desliza bajo la pestaña activa de un grupo. Escribe la posición y el
 * ancho de `.on` en variables CSS del contenedor; el dibujo vive en `motion.css`.
 * La primera vez aparece en su lugar, sin deslizarse desde el borde.
 */
export function useIndicator(ref: RefObject<HTMLElement | null>, activeKey: unknown) {
  useLayoutEffect(() => {
    const box = ref.current;
    if (!box) return;
    const place = () => {
      const on = box.querySelector<HTMLElement>(":scope > .on, :scope > * > .on");
      if (!on) {
        box.style.setProperty("--ind-o", "0");
        return;
      }
      box.style.setProperty("--ind-x", `${on.offsetLeft}px`);
      box.style.setProperty("--ind-y", `${on.offsetTop}px`);
      box.style.setProperty("--ind-w", `${on.offsetWidth}px`);
      box.style.setProperty("--ind-h", `${on.offsetHeight}px`);
      box.style.setProperty("--ind-o", "1");
    };
    place();
    // Activa la transición recién después de la primera posición. Va en un atributo (no en
    // `className`) para que React no lo borre al volver a pintar el contenedor.
    const ready = window.setTimeout(() => box.setAttribute("data-ind", ""), 50);
    const ro = new ResizeObserver(place);
    ro.observe(box);
    box.querySelectorAll(":scope > *").forEach((c) => ro.observe(c));
    return () => {
      window.clearTimeout(ready);
      ro.disconnect();
    };
  }, [ref, activeKey]);
}

/**
 * Tira de pestañas con desplazamiento lateral: marca si hay más a la izquierda o a la
 * derecha (para difuminar ese borde) y trae a la vista la pestaña activa.
 */
export function useScrollStrip(ref: RefObject<HTMLElement | null>, activeKey: unknown) {
  const [edges, setEdges] = useState({ left: false, right: false });

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () =>
      setEdges({ left: el.scrollLeft > 2, right: el.scrollLeft + el.clientWidth < el.scrollWidth - 2 });
    update();
    el.addEventListener("scroll", update, { passive: true });
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", update);
      ro.disconnect();
    };
  }, [ref, activeKey]);

  useEffect(() => {
    const on = ref.current?.querySelector<HTMLElement>(".on");
    on?.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", inline: "nearest", block: "nearest" });
  }, [ref, activeKey]);

  /** La rueda vertical del mouse recorre la tira de lado, con suavidad. */
  const onWheel = (e: WheelEvent<HTMLElement>) => {
    if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
    e.currentTarget.scrollBy({ left: e.deltaY, behavior: reducedMotion() ? "auto" : "smooth" });
  };

  const className = `${edges.left ? " fade-l" : ""}${edges.right ? " fade-r" : ""}`;
  return { className, onWheel };
}
