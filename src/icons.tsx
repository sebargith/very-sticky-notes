/** Íconos de trazo simples para la pestaña del borde. */
const stroke = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

const PIN = "M10 2.5l3.5 3.5-2.3 1.2-2.2 2.2.4 3-1.2 1.1-2.4-2.4L3 14l-.5-.5 2.9-2.8L3 8.3l1.1-1.2 3 .4 2.2-2.2z";

export const Icon = {
  pin: (on: boolean) => (
    <svg className="ico" viewBox="0 0 16 16" {...stroke} fill={on ? "currentColor" : "none"}>
      <path d={PIN} />
    </svg>
  ),
  open: (
    <svg className="ico" viewBox="0 0 16 16" {...stroke}>
      <path d="M9 3h4v4M13 3L7.5 8.5M11 9.5V13H3V5h3.5" />
    </svg>
  ),
  /** Dos flechas hacia las esquinas: pasar a la ventana grande. */
  expand: (
    <svg className="ico" viewBox="0 0 16 16" {...stroke}>
      <path d="M9.5 2.5h4v4M13.5 2.5L9 7M6.5 13.5h-4v-4M2.5 13.5L7 9" />
    </svg>
  ),
  trash: (
    <svg className="ico" viewBox="0 0 16 16" {...stroke}>
      <path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" />
    </svg>
  ),
  plus: (
    <svg className="ico" viewBox="0 0 16 16" {...stroke} strokeWidth={1.8}>
      <path d="M8 3.5v9M3.5 8h9" />
    </svg>
  ),
  back: (
    <svg className="ico" viewBox="0 0 16 16" {...stroke} strokeWidth={1.6}>
      <path d="M10 3.5L5.5 8l4.5 4.5" />
    </svg>
  ),
  /** Candado: la pestaña se queda abierta aunque salga el mouse. */
  lock: (on: boolean) => (
    <svg className="ico" viewBox="0 0 16 16" {...stroke}>
      <rect x="3.5" y="7" width="9" height="6.5" rx="1.5" fill={on ? "currentColor" : "none"} />
      <path d={on ? "M5.5 7V5a2.5 2.5 0 015 0v2" : "M5.5 7V5a2.5 2.5 0 014.8-1"} />
    </svg>
  ),
};
